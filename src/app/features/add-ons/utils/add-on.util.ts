import { Reservation, ReservationType } from '../../reservations/models/reservation.model';
import { AddOn, AddOnQtyRule, ReservationAddOn } from '../models/add-on.model';

/** Per add-on id: whether it is switched on, and the quantity for MANUAL add-ons. */
export type AddOnSelection = Record<string, { on: boolean; qty: number }>;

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

/** The selection matching a reservation's add-ons, or the defaults for a new line. */
export function selectionFor(
  offered: AddOn[],
  current: ReservationAddOn[] | null | undefined,
  useDefaults: boolean,
): AddOnSelection {
  const selection: AddOnSelection = {};
  for (const addOn of offered) {
    const booked = current?.find((a) => a.addOnId === addOn.id);
    selection[addOn.id] = booked
      ? { on: true, qty: booked.qty || 1 }
      : { on: useDefaults && !!addOn.defaultOn, qty: 1 };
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
 * snapshot (cost, supplier); only the quantity follows the current pax.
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
    result.push(
      booked
        ? { ...booked, qty }
        : {
            addOnId: addOn.id,
            code: addOn.code,
            name: addOn.name,
            qty,
            unitCost: addOn.unitCost ?? 0,
            partnerId: addOn.partnerId ?? null,
            partnerName: addOn.partnerName ?? null,
          },
    );
  }
  // Booked add-ons that are no longer in the list (deleted, or the list did not load) stay as they are.
  const offeredIds = new Set(offered.map((a) => a.id));
  for (const booked of current ?? []) {
    if (!offeredIds.has(booked.addOnId)) result.push(booked);
  }
  return result;
}

/** "2 × Garland, 1 × Baby seat" — the wording shown in planning and at the airport. */
export function addOnsLabel(addOns: ReservationAddOn[] | null | undefined): string {
  return (addOns ?? []).map((a) => `${a.qty} × ${a.name}`).join(', ');
}

/** Normalizes a code: upper case, words joined by underscores (e.g. "Baby seat" → BABY_SEAT). */
export function normalizeAddOnCode(code: string): string {
  return (code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
