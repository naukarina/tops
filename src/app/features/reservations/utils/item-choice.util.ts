import { Item } from '../../items/models/item.model';
import { Product } from '../../products/models/product.model';
import { Reservation, ReservationItemChoice } from '../models/reservation.model';

/**
 * Virtual items and their real options.
 *
 * A product may contain virtual items (placeholders such as "Lunch"). Real
 * items point to the virtual item they can replace (Item.virtualItemId). For
 * each reservation, the planner picks one real item per virtual item; the
 * choice is stored in reservation.itemChoices.
 */

/** Cost of the item on `date`: the validity covering it, else the latest one. */
export function itemCostOn(item: Item, date: Date | null): number | null {
  const validities = item.validities ?? [];
  if (validities.length === 0) return null;
  if (date) {
    const t = date.getTime();
    const hit = validities.find((v) => {
      const from = v.from?.toDate?.();
      const to = v.to?.toDate?.();
      if (!from || !to) return false;
      to.setHours(23, 59, 59, 999);
      return t >= from.getTime() && t <= to.getTime();
    });
    if (hit) return hit.cost;
  }
  return validities[validities.length - 1].cost ?? null;
}

export interface ItemCatalog {
  byId: Map<string, Item>;
  optionsByVirtual: Map<string, Item[]>; // virtual item id → real items that can replace it
}

export function buildItemCatalog(items: Item[]): ItemCatalog {
  const byId = new Map(items.map((i) => [i.id, i]));
  const optionsByVirtual = new Map<string, Item[]>();
  for (const item of items) {
    if (item.virtual || !item.virtualItemId) continue;
    optionsByVirtual.set(item.virtualItemId, [...(optionsByVirtual.get(item.virtualItemId) ?? []), item]);
  }
  for (const list of optionsByVirtual.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return { byId, optionsByVirtual };
}

/** One virtual item of a reservation's product, with its options and the current choice. */
export interface ItemChoiceSlot {
  virtual: Item;
  options: Item[];
  choice: ReservationItemChoice | null;
}

export function itemChoiceSlots(
  r: Reservation,
  product: Product | null | undefined,
  catalog: ItemCatalog,
): ItemChoiceSlot[] {
  if (!product?.itemIds?.length) return [];
  const slots: ItemChoiceSlot[] = [];
  for (const id of product.itemIds) {
    const virtual = catalog.byId.get(id);
    if (!virtual?.virtual) continue;
    slots.push({
      virtual,
      options: catalog.optionsByVirtual.get(id) ?? [],
      choice: r.itemChoices?.find((c) => c.virtualItemId === id) ?? null,
    });
  }
  return slots;
}

/** Slots still waiting for a choice (only those that have options to choose from). */
export function openSlots(slots: ItemChoiceSlot[]): ItemChoiceSlot[] {
  return slots.filter((s) => !s.choice?.itemId && s.options.length > 0);
}
