// Checks an imported database: counts and the links between documents.
import { admin } from './lib.mjs';
const emulator = process.argv.includes('--emulator');
if (emulator) process.env.FIRESTORE_EMULATOR_HOST = 'localhost:8080';
const project = process.argv[process.argv.indexOf('--project') + 1] || 'kreola-tops-new';
admin.initializeApp({ projectId: project });
const db = admin.firestore();
const all = async (c) => new Map((await db.collection(c).get()).docs.map((d) => [d.id, d.data()]));
const problems = {};
const bad = (what, id) => ((problems[what] ??= []).length < 5 && problems[what].push(id), (problems[what].n = (problems[what].n || 0) + 1));
const [orders, res, trips, pays, cns, gis, partners, guests, products] = await Promise.all(
  ['sales-orders', 'reservations', 'trips', 'payments', 'credit-notes', 'group-invoices', 'partners', 'guests', 'products'].map(all));
for (const [id, r] of res) {
  const o = orders.get(r.salesOrderId);
  if (!o) bad('reservation → missing order', id);
  else if (o.currencyName !== r.currencyName) bad('reservation currency ≠ order currency', id);
  if (r.fulfillment?.tripId && !trips.get(r.fulfillment.tripId)?.reservationIds.includes(id)) bad('reservation → trip not listing it', id);
  if (r.productId && !products.has(r.productId)) bad('reservation → missing product', id);
  if (!r.companyId) bad('no companyId', id);
}
for (const [id, t] of trips) for (const rid of t.reservationIds) if (res.get(rid)?.fulfillment?.tripId !== id) bad('trip → reservation not pointing back', id);
for (const [id, o] of orders) {
  if (!partners.has(o.partnerId)) bad('order → missing partner', id);
  if (o.guestId && !guests.has(o.guestId)) bad('order → missing guest', id);
  if (o.groupInvoiceId && !gis.has(o.groupInvoiceId)) bad('order → missing group invoice', id);
  if (!(o.orderNumber > 0)) bad('order without number', id);
}
for (const [id, p] of pays) if (!orders.has(p.salesOrderId)) bad('payment → missing order', id);
// Partner ids (hotels and tour operators use their own id since the externalId change).
for (const [id, g] of guests) if (g.tourOperatorId && !partners.has(g.tourOperatorId)) bad('guest → missing tour operator', id);
for (const [id, r] of res) if (r.fulfillment?.supplierId && !partners.has(r.fulfillment.supplierId)) bad('reservation → missing supplier', id);
for (const [id, g] of gis) if (g.partnerId && !partners.has(g.partnerId)) bad('group invoice → missing partner', id);
for (const c of ['items', 'purchase-orders']) for (const d of (await db.collection(c).get()).docs) {
  const pid = d.get('partnerId') || d.get('supplierId');
  if (pid && !partners.has(pid)) bad(`${c} → missing partner`, d.id);
}
const byType = {}; for (const p of partners.values()) byType[p.type] = (byType[p.type] || 0) + 1;
console.log('partners by type', byType);
for (const [id, c] of cns) if (!orders.has(c.salesOrderId)) bad('credit note → missing order', id);
for (const [id, g] of gis) for (const sid of g.salesOrderIds) if (orders.get(sid)?.groupInvoiceId !== id) bad('group invoice → order not pointing back', id);
console.log('counts', { orders: orders.size, reservations: res.size, trips: trips.size, payments: pays.size, creditNotes: cns.size, groupInvoices: gis.size, partners: partners.size, guests: guests.size });
console.log(Object.keys(problems).length ? problems : 'no broken links');
