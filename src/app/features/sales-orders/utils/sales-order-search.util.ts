import { Timestamp } from '@angular/fire/firestore';

import { matchesSearch, searchWords } from '@core/utils/search-keys';
import { SalesOrder, SalesOrderStatus } from '../models/sales-order.model';

/** The searches of the old Kreola booking list (staff transfers have their own page), plus the order number. */
export type SalesOrderSearchType =
  | 'arrival'
  | 'departure'
  | 'activityDate'
  | 'created'
  | 'fileRef'
  | 'guestName'
  | 'partner'
  | 'orderNumber';

export interface SalesOrderSearch {
  type: SalesOrderSearchType;
  from: Date | null;
  to: Date | null;
  text: string; // fileRef, guestName, orderNumber
  partnerId: string | null; // partner
  finalizedOnly: boolean; // partner
}

/** Longest activity period: each search reads every reservation of the period. */
export const ACTIVITY_MAX_DAYS = 7;
/** Longest period of the other date searches, counted from the start date. */
const MONTH_DAYS = 31;

export const DATE_SEARCHES: readonly SalesOrderSearchType[] = [
  'arrival',
  'departure',
  'activityDate',
  'created',
  'partner',
];

/** End of the period proposed for a start date: a week for activities, a month for the rest. */
export function defaultSearchEnd(type: SalesOrderSearchType, from: Date): Date {
  if (type === 'activityDate') {
    return new Date(from.getFullYear(), from.getMonth(), from.getDate() + ACTIVITY_MAX_DAYS - 1);
  }
  // 31 Jan + 1 month is the last day of February, not 3 March.
  const lastDay = new Date(from.getFullYear(), from.getMonth() + 2, 0).getDate();
  return new Date(from.getFullYear(), from.getMonth() + 1, Math.min(from.getDate(), lastDay));
}

/** Last day a search starting on `from` may reach: a search never reads more than that. */
export function maxSearchEnd(type: SalesOrderSearchType, from: Date): Date {
  const days = type === 'activityDate' ? ACTIVITY_MAX_DAYS - 1 : MONTH_DAYS;
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
}

/** The number in "65187", "0065187" or "SO - 65187", or null. */
export function typedOrderNumber(text: string): number | null {
  const n = Number(text.replace(/\D/g, ''));
  return n > 0 ? n : null;
}

/** Orders imported from Kreola that were staff transfers (new ones are on the Staff transfers page). */
export function isStaffTransferOrder(order: SalesOrder): boolean {
  const kreola = (order.extensions as { kreola?: { staffTransfer?: unknown } } | undefined)?.kreola;
  return !!kreola?.staffTransfer;
}

/** True when the day of `date` is within from–to, both included; an empty end is open. */
function inPeriod(date: Timestamp | null | undefined, from: Date | null, to: Date | null): boolean {
  if (!date) return false;
  const time = date.toMillis();
  if (from && time < new Date(from).setHours(0, 0, 0, 0)) return false;
  if (to && time > new Date(to).setHours(23, 59, 59, 999)) return false;
  return true;
}

/**
 * Keeps the orders of the search among those read from the database, which can be a
 * few more (e.g. all guests with one of the typed words).
 * As in Kreola, arrival, departure and activity searches leave staff transfers out.
 */
export function filterSalesOrders(orders: SalesOrder[], search: SalesOrderSearch): SalesOrder[] {
  const { type, from, to } = search;
  switch (type) {
    case 'arrival':
      return orders.filter((o) => !isStaffTransferOrder(o) && inPeriod(o.guestArrivalDate, from, to));
    case 'departure':
      return orders.filter((o) => !isStaffTransferOrder(o) && inPeriod(o.guestDepartureDate, from, to));
    case 'activityDate':
      return orders.filter((o) => !isStaffTransferOrder(o));
    case 'created':
      return orders.filter((o) => inPeriod(o.createdAt as unknown as Timestamp, from, to));
    case 'fileRef':
      return searchWords(search.text).length ? orders.filter((o) => matchesSearch(search.text, o.fileRef)) : [];
    case 'guestName':
      return searchWords(search.text).length ? orders.filter((o) => matchesSearch(search.text, o.guestName)) : [];
    case 'partner':
      return search.partnerId
        ? orders.filter(
            (o) =>
              o.partnerId === search.partnerId &&
              inPeriod(o.guestArrivalDate, from, to) &&
              (!search.finalizedOnly || o.status === SalesOrderStatus.FINALIZED),
          )
        : [];
    case 'orderNumber': {
      const orderNumber = typedOrderNumber(search.text);
      return orderNumber ? orders.filter((o) => o.orderNumber === orderNumber) : [];
    }
  }
}
