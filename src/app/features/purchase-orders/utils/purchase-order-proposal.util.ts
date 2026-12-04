import { Item, UnitType } from '../../items/models/item.model';
import { Partner } from '../../partners/models/partner.model';
import { Product } from '../../products/models/product.model';
import { Reservation, ReservationStatus } from '../../reservations/models/reservation.model';
import { itemCostOn } from '../../reservations/utils/item-choice.util';
import { PurchaseOrderLine, round2, voucherRefOf } from '../models/purchase-order.model';

/**
 * Proposes purchase-order lines from reservations: what each reservation
 * costs, per supplier, from the items of its product.
 *
 * - Only reservations the supplier will deliver: CONFIRMED, DONE and NO_SHOW
 *   (suppliers usually charge no-shows). REQUESTED waits for confirmation;
 *   CANCELLED is skipped.
 * - Virtual items use the real item chosen in Operations; an open choice is
 *   reported as a problem.
 * - Items with orderFromSupplier === false are in-house (own vehicles, staff)
 *   and never ordered.
 * - Quantity follows the item's unit type: adults, children, infants (× qty
 *   of the reservation), or units (= qty).
 * - A reservation item already on an active purchase order (its key is in
 *   `orderedKeys`) is not proposed again.
 */

/** Reservation statuses whose costs are ordered. */
export const ORDERABLE_STATUSES: ReservationStatus[] = [
  ReservationStatus.CONFIRMED,
  ReservationStatus.DONE,
  ReservationStatus.NO_SHOW,
];

export interface ProposalInput {
  reservations: Reservation[];
  products: Product[];
  items: Item[];
  partners: Partner[];
  orderedKeys: Set<string>;
}

export interface SupplierProposal {
  supplierId: string;
  supplierName: string;
  supplierEmail: string | null;
  lines: PurchaseOrderLine[];
  total: number;
}

export interface ProposalProblem {
  reservation: Reservation;
  message: string;
}

export interface Proposal {
  suppliers: SupplierProposal[];
  problems: ProposalProblem[];
  alreadyOrdered: number; // reservation items skipped because a PO has them
}

export function lineKey(reservationId: string, itemId: string): string {
  return `${reservationId}:${itemId}`;
}

/** How many units of `item` one reservation needs. */
export function quantityFor(item: Pick<Item, 'unitType'>, r: Pick<Reservation, 'qty' | 'pax'>): number {
  const qty = r.qty || 1;
  switch (item.unitType) {
    case UnitType.ADULT:
      return (r.pax?.adult ?? 0) * qty;
    case UnitType.CHILD:
      return (r.pax?.child ?? 0) * qty;
    case UnitType.INFANT:
      return (r.pax?.infant ?? 0) * qty;
    default:
      return qty;
  }
}

/** The real items a reservation consumes: its product's items, virtual ones replaced by the choice. */
function realItemsOf(
  r: Reservation,
  product: Product,
  itemsById: Map<string, Item>,
  problems: ProposalProblem[],
): Item[] {
  const result: Item[] = [];
  for (const id of product.itemIds ?? []) {
    const item = itemsById.get(id);
    if (!item) {
      problems.push({ reservation: r, message: `${product.name}: an item of the product no longer exists.` });
      continue;
    }
    if (!item.virtual) {
      result.push(item);
      continue;
    }
    const chosenId = r.itemChoices?.find((c) => c.virtualItemId === item.id)?.itemId;
    if (chosenId) {
      const chosen = itemsById.get(chosenId);
      if (chosen) result.push(chosen);
      else problems.push({ reservation: r, message: `The item chosen for "${item.name}" no longer exists.` });
    } else if ([...itemsById.values()].some((i) => i.virtualItemId === item.id)) {
      // Only a problem when there is something to choose; otherwise it is an estimate only.
      problems.push({ reservation: r, message: `Choose the real item for "${item.name}" in Operations.` });
    }
  }
  return result;
}

export function proposePurchaseOrders(input: ProposalInput): Proposal {
  const productsById = new Map(input.products.map((p) => [p.id, p]));
  const itemsById = new Map(input.items.map((i) => [i.id, i]));
  const partnersById = new Map(input.partners.map((p) => [p.id, p]));
  const bySupplier = new Map<string, SupplierProposal>();
  const problems: ProposalProblem[] = [];
  let alreadyOrdered = 0;

  const reservations = input.reservations
    .filter((r) => ORDERABLE_STATUSES.includes(r.status) && r.productId)
    .sort((a, b) => (a.date?.toMillis() ?? 0) - (b.date?.toMillis() ?? 0));

  for (const r of reservations) {
    const product = productsById.get(r.productId!);
    if (!product) {
      problems.push({ reservation: r, message: `Product "${r.productName ?? r.productId}" no longer exists.` });
      continue;
    }
    for (const item of realItemsOf(r, product, itemsById, problems)) {
      if (item.orderFromSupplier === false) continue;
      const key = lineKey(r.id, item.id);
      if (input.orderedKeys.has(key)) {
        alreadyOrdered++;
        continue;
      }
      if (!item.partnerId) {
        problems.push({ reservation: r, message: `Item "${item.name}" has no supplier.` });
        continue;
      }
      const qty = quantityFor(item, r);
      if (qty <= 0) {
        // A per-person cost on a reservation without any pax is a data gap, not "nothing to order".
        const paxTotal = (r.pax?.adult ?? 0) + (r.pax?.child ?? 0) + (r.pax?.infant ?? 0);
        if (paxTotal === 0 && item.unitType !== UnitType.UNIT) {
          problems.push({ reservation: r, message: `No pax on the reservation, so "${item.name}" (per person) costs nothing.` });
        }
        continue; // otherwise e.g. a per-child cost on a reservation without children
      }
      const unitCost = itemCostOn(item, r.date?.toDate() ?? null);
      if (unitCost == null) {
        problems.push({ reservation: r, message: `Item "${item.name}" has no cost.` });
        continue;
      }

      const partner = partnersById.get(item.partnerId);
      let supplier = bySupplier.get(item.partnerId);
      if (!supplier) {
        supplier = {
          supplierId: item.partnerId,
          supplierName: partner?.name ?? item.partnerName ?? 'Unknown supplier',
          supplierEmail: partner?.contactInfo?.email ?? null,
          lines: [],
          total: 0,
        };
        bySupplier.set(item.partnerId, supplier);
      }
      const total = round2(qty * unitCost);
      supplier.lines.push({
        key,
        reservationId: r.id,
        salesOrderId: r.salesOrderId ?? null,
        voucherRef: voucherRefOf(r.id),
        guestName: r.guestName ?? null,
        serviceDate: r.date ?? null,
        itemId: item.id,
        description: item.name,
        unitType: item.unitType ?? null,
        qty,
        unitCost,
        total,
      });
      supplier.total = round2(supplier.total + total);
    }
  }

  return {
    suppliers: [...bySupplier.values()].sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
    problems,
    alreadyOrdered,
  };
}
