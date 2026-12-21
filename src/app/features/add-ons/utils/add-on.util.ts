import { Reservation, ReservationType } from '../../reservations/models/reservation.model';
import { AddOn, AddOnQtyRule, ReservationAddOn } from '../models/add-on.model';

/** One add-on as chosen in the line dialog. */
export interface AddOnChoice {
  on: boolean;
  qty: number; // MANUAL add-ons only
  charged: boolean; // invoiced to the tour operator
  unitPrice: number; // per unit, in the line's currency
}

/** Per add-on id. */
export type AddOnSelection = Record<string, AddOnChoice>;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Add-ons offered on a service line: active ones for its type, plus any already on it. */
export function offeredAddOns(
  addOns: AddOn[],
  type: ReservationType,
  current: ReservationAddOn[] | null | undefined,
): AddOn[] {
  const selected = new Set((current ?? []).map((a) => a.addOnId));
  return addOns.filter(
    (a) => selected.has(a.id) || (a.active && (a.reservationTypes ?? []).includes(type)),
  );
}

/**
 * The selection matching a reservation's add-ons, or the defaults for a new
 * line. `priceOf` gives the default selling price (line currency) of an add-on.
 */
export function selectionFor(
  offered: AddOn[],
  current: ReservationAddOn[] | null | undefined,
  useDefaults: boolean,
  priceOf: (addOn: AddOn) => number,
): AddOnSelection {
  const selection: AddOnSelection = {};
  for (const addOn of offered) {
    const booked = current?.find((a) => a.addOnId === addOn.id);
    selection[addOn.id] = booked
      ? {
          on: true,
          qty: booked.qty || 1,
          charged: !!booked.charged,
          unitPrice: booked.unitPrice ?? priceOf(addOn),
        }
      : {
          on: useDefaults && !!addOn.defaultOn,
          qty: 1,
          charged: !!addOn.chargeByDefault,
          unitPrice: priceOf(addOn),
        };
  }
  return selection;
}

/** How many of an add-on one reservation needs. */
export function addOnQty(
  addOn: Pick<AddOn, 'qtyRule'>,
  r: Pick<Reservation, 'pax' | 'qty'>,
  manualQty: number | null | undefined,
): number {
  switch (addOn.qtyRule) {
    case AddOnQtyRule.PER_BOOKING:
      return 1;
    case AddOnQtyRule.MANUAL:
      return Math.max(0, Math.round(Number(manualQty) || 0));
    case AddOnQtyRule.PER_PERSON:
    default: {
      const persons = (r.pax?.adult ?? 0) + (r.pax?.child ?? 0);
      return persons > 0 ? persons : r.qty || 1;
    }
  }
}

/**
 * The add-ons to store on a reservation. Add-ons kept from before keep their
 * cost and supplier snapshot; quantity, charging and price follow the dialog.
 */
export function toReservationAddOns(
  offered: AddOn[],
  selection: AddOnSelection,
  r: Pick<Reservation, 'pax' | 'qty'>,
  current: ReservationAddOn[] | null | undefined,
): ReservationAddOn[] {
  const result: ReservationAddOn[] = [];
  for (const addOn of offered) {
    const sel = selection[addOn.id];
    if (!sel?.on) continue;
    const qty = addOnQty(addOn, r, sel.qty);
    if (qty <= 0) continue;
    const booked = current?.find((a) => a.addOnId === addOn.id);
    const base: ReservationAddOn = booked ?? {
      addOnId: addOn.id,
      code: addOn.code,
      name: addOn.name,
      qty,
      unitCost: addOn.unitCost ?? 0,
      partnerId: addOn.partnerId ?? null,
      partnerName: addOn.partnerName ?? null,
    };
    const unitPrice = round2(Math.max(0, Number(sel.unitPrice) || 0));
    result.push({
      ...base,
      qty,
      charged: sel.charged,
      unitPrice: sel.charged ? unitPrice : null,
      totalPrice: sel.charged ? round2(unitPrice * qty) : 0,
    });
  }
  // Booked add-ons that are no longer in the list (deleted, or the list did not load) stay as they are.
  const offeredIds = new Set(offered.map((a) => a.id));
  for (const booked of current ?? []) {
    if (!offeredIds.has(booked.addOnId)) result.push(booked);
  }
  return result;
}

/** What the tour operator pays for the add-ons of a line (part of its totalPrice). */
export function chargedAddOnsTotal(addOns: ReservationAddOn[] | null | undefined): number {
  return round2(
    (addOns ?? []).reduce((sum, a) => sum + (a.charged ? (a.totalPrice ?? 0) : 0), 0),
  );
}

/** "2 × Garland, 1 × Baby seat" — the wording shown in planning and at the airport. */
export function addOnsLabel(addOns: ReservationAddOn[] | null | undefined): string {
  return (addOns ?? []).map((a) => `${a.qty} × ${a.name}`).join(', ');
}

/**
 * Invoice rows: each line, then one row per charged add-on (same date and
 * voucher). The line's own row shows the service total only, so the rows add
 * up to the same order total.
 */
export function withChargedAddOnRows(lines: Reservation[]): Reservation[] {
  const rows: Reservation[] = [];
  for (const r of lines) {
    const charged = (r.addons ?? []).filter((a) => a.charged && (a.totalPrice ?? 0) > 0);
    if (!charged.length) {
      rows.push(r);
      continue;
    }
    rows.push({ ...r, totalPrice: round2((r.totalPrice || 0) - chargedAddOnsTotal(charged)) });
    for (const a of charged) {
      rows.push({
        ...r,
        id: `${r.id}:addon:${a.addOnId}`,
        productName: `Add-on: ${a.name}`,
        hotelName: null,
        flightNumber: null,
        flightTime: null,
        fromLocation: null,
        toLocation: null,
        qty: a.qty,
        unitPrice: a.unitPrice ?? 0,
        discountPercent: null,
        totalPrice: a.totalPrice ?? 0,
        addons: null,
      });
    }
  }
  return rows;
}

/** Normalizes a code: upper case, words joined by underscores (e.g. "Baby seat" → BABY_SEAT). */
export function normalizeAddOnCode(code: string): string {
  return (code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
