import { Timestamp } from '@angular/fire/firestore';

import { SalesOrder } from '../models/sales-order.model';
import { SalesOrderSearch, defaultSearchEnd, filterSalesOrders, maxSearchEnd, typedOrderNumber } from './sales-order-search.util';

const at = (y: number, m: number, d: number, h = 0) => Timestamp.fromDate(new Date(y, m - 1, d, h));
const order = (id: string, data: object) => ({ id, status: 'DRAFT', ...data }) as unknown as SalesOrder;
const staff = { kreola: { staffTransfer: true } };

const orders = [
  order('a', { orderNumber: 65187, guestName: 'Nicodème VITRÉ', fileRef: 'KR-123', partnerId: 'p1', status: 'FINALIZED',
    guestArrivalDate: at(2026, 12, 1), guestDepartureDate: at(2026, 12, 10), createdAt: at(2026, 11, 5, 23) }),
  order('b', { guestName: 'Jane Doe', fileRef: null, partnerId: 'p1',
    guestArrivalDate: at(2026, 12, 31), guestDepartureDate: null, createdAt: at(2026, 11, 6) }),
  order('c', { guestName: 'OFFICE STAFF', fileRef: null, partnerId: 'p2', extensions: staff,
    guestArrivalDate: at(2026, 12, 5), guestDepartureDate: at(2026, 12, 5), createdAt: at(2026, 11, 5) }),
  order('d', { guestName: null, fileRef: null, partnerId: 'p2', guestArrivalDate: null, guestDepartureDate: null,
    createdAt: at(2026, 10, 1) }),
];

const find = (search: Partial<SalesOrderSearch>) =>
  filterSalesOrders(
    orders,
    { type: 'arrival', from: null, to: null, text: '', partnerId: null, finalizedOnly: false, ...search },
  ).map((o) => o.id);

describe('filterSalesOrders', () => {
  const december = { from: new Date(2026, 11, 1), to: new Date(2026, 11, 31) };

  it('includes both ends of the period and leaves staff transfers out of arrivals and departures', () => {
    expect(find({ type: 'arrival', ...december })).toEqual(['a', 'b']);
    expect(find({ type: 'departure', ...december })).toEqual(['a']);
  });

  it('finds created orders until the end of the last day', () => {
    expect(find({ type: 'created', from: new Date(2026, 10, 5), to: new Date(2026, 10, 5) })).toEqual(['a', 'c']);
  });

  it('leaves staff transfers out of activities', () => {
    expect(find({ type: 'activityDate', ...december })).toEqual(['a', 'b', 'd']);
  });

  it('finds the word starts of a file ref or guest name, whatever the case and accents', () => {
    expect(find({ type: 'fileRef', text: ' kr-1 ' })).toEqual(['a']);
    expect(find({ type: 'guestName', text: 'vitre nico' })).toEqual(['a']);
    expect(find({ type: 'guestName', text: ' ' })).toEqual([]);
    expect(find({ type: 'fileRef', text: '' })).toEqual([]);
  });

  it('finds the arrivals of a partner, finalized ones only when asked', () => {
    expect(find({ type: 'partner', ...december })).toEqual([]);
    expect(find({ type: 'partner', ...december, partnerId: 'p1' })).toEqual(['a', 'b']);
    expect(find({ type: 'partner', ...december, partnerId: 'p1', finalizedOnly: true })).toEqual(['a']);
  });

  it('finds an order number however it is typed', () => {
    for (const text of ['65187', '0065187', 'SO - 65187']) expect(find({ type: 'orderNumber', text })).toEqual(['a']);
    expect(find({ type: 'orderNumber', text: 'abc' })).toEqual([]);
    expect(typedOrderNumber('0')).toBeNull();
  });
});

describe('defaultSearchEnd', () => {
  it('never passes the longest period', () => {
    for (let d = 0; d < 400; d++) {
      const from = new Date(2026, 0, 1 + d);
      expect(defaultSearchEnd('arrival', from) <= maxSearchEnd('arrival', from)).toBeTrue();
    }
    expect(maxSearchEnd('activityDate', new Date(2026, 11, 1))).toEqual(new Date(2026, 11, 7));
  });

  it('is a week for activities and a month for the rest', () => {
    expect(defaultSearchEnd('activityDate', new Date(2026, 11, 28))).toEqual(new Date(2027, 0, 3));
    expect(defaultSearchEnd('arrival', new Date(2026, 11, 19))).toEqual(new Date(2027, 0, 19));
    expect(defaultSearchEnd('arrival', new Date(2027, 0, 31))).toEqual(new Date(2027, 1, 28));
  });
});
