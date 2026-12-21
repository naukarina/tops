// kreola-tops export → TOPS documents. Pure: no database access.
// See docs/migration-from-kreola-tops.md for the reasoning behind each rule.
import { fullName, isoDay, num, parseDate, round2, str } from './lib.mjs';
import { searchKeys } from './search-keys.mjs';

const CURRENCIES = ['MUR', 'USD', 'EUR', 'GBP', 'ZAR', 'AUD', 'CHF'];
const ITEM_CATEGORIES = ['AIRPORT TRANSFER', 'INTER HOTEL TRANSFER', 'EXCURSION TRANSFER', 'EXCURSION', 'CAR RENTAL', 'RODRIGUES', 'SHUTTLE', 'WEDDING', 'TRAVELING_STAFF', 'ELSE'];
const UNIT_TYPES = ['ADULT', 'INFANT', 'CHILD', 'UNIT'];
const LANGUAGES = ['EN', 'FR', 'DE', 'IT', 'ES'];

/**
 * @param data   export, by collection name
 * @param ctx    { company: {id, name}, today: 'YYYY-MM-DD', topsUidByEmail: Map }
 * @returns { docs: { [collection]: [{id, data}] }, report }
 */
export function mapAll(data, ctx) {
  const report = { skipped: {}, warnings: {}, counts: {} };
  const skip = (coll, reason, id) => {
    const r = (report.skipped[coll] ??= {});
    (r[reason] ??= { count: 0, examples: [] }).count++;
    if (r[reason].examples.length < 5) r[reason].examples.push(id);
  };
  const warn = (coll, reason, id) => {
    const r = (report.warnings[coll] ??= {});
    (r[reason] ??= { count: 0, examples: [] }).count++;
    if (r[reason].examples.length < 5) r[reason].examples.push(id);
  };
  const get = (name) => data[name] ?? [];
  const out = {};
  const put = (coll, id, doc) => (out[coll] ??= new Map()).set(id, doc);

  // ---- users: Kreola uid → TOPS uid (same email), else the Kreola uid ----
  const kUsers = new Map(get('userprofiles').map((u) => [u.uid || u._id, u]));
  const uidOf = (user) => {
    if (!user?.uid) return null;
    const email = (user.email || kUsers.get(user.uid)?.email || '').toLowerCase();
    return ctx.topsUidByEmail.get(email) ?? user.uid;
  };

  // Base fields every document gets (BaseDocument), from Kreola's audit blocks.
  const base = (k) => {
    const createdAt = k.created?.date instanceof Date ? k.created.date : parseDate(k.created?.dateFormat) ?? new Date();
    const updatedAt = k.lastModified?.date instanceof Date ? k.lastModified.date : parseDate(k.lastModified?.dateFormat) ?? createdAt;
    const cu = k.created?.user && typeof k.created.user === 'object' ? k.created.user : null;
    const uu = k.lastModified?.user && typeof k.lastModified.user === 'object' ? k.lastModified.user : cu;
    return {
      createdAt,
      updatedAt,
      createdBy: uidOf(cu) ?? 'kreola-import',
      createdByName: fullName(cu) ?? 'Kreola import',
      updatedBy: uidOf(uu) ?? 'kreola-import',
      updatedByName: fullName(uu) ?? 'Kreola import',
      documentStatus: 'ACTIVE',
      companyId: ctx.company.id,
      companyName: ctx.company.name,
    };
  };
  const currency = (c) => {
    const n = typeof c === 'string' ? c : c?.name;
    return CURRENCIES.includes(n) ? n : null;
  };

  // ---- currencies ----
  const rates = new Map([['MUR', 1]]);
  for (const c of get('currencies')) {
    const name = currency(c.name);
    if (!name) { skip('currencies', 'currency not supported in TOPS', c.name); continue; }
    rates.set(name, num(c.rate));
    if (name === 'MUR') continue; // base currency: no entry
    put('currencies', c._id, { ...base(c), name, exchangeRate: num(c.rate), isActive: true });
  }
  const crossRate = (from, to) => (from === to ? 1 : Math.round(((rates.get(from) || 0) / (rates.get(to) || 1)) * 1e6) / 1e6);

  // ---- partners: suppliers, sales reps, billing tour operators, hotels ----
  const typeOf = (t) => (t === 'ATS' || !t ? 'SUPPLIER' : ['HOTEL', 'TOUR_OPERATOR', 'SUPPLIER', 'SALES_REP'].includes(t) ? t : 'SUPPLIER');
  const partnerDoc = (p, extra = {}) => ({
    name: str(p.name) ?? '(no name)',
    type: typeOf(p.partnerType),
    contactInfo: {
      email: str(p.email) ?? undefined, tel: str(p.tel) ?? undefined, tel2: str(p.tel2) ?? undefined,
      address: str(p.address) ?? undefined, zip: str(p.zip) ?? undefined, town: str(p.town) ?? undefined, country: str(p.country) ?? undefined,
    },
    taxinfo: { brn: str(p.brn) ?? undefined, isVatRegistered: !!p.isVat, vatNumber: str(p.vat) ?? undefined },
    currencyName: currency(p.currency) ?? 'MUR',
    remarks: str(p.remarks) ?? undefined,
    isActive: !(p.deactivated === true || p.status === 'DELETED' || p.status === 'INACTIVE'),
    extensions: { kreola: { partnerCode: p.partnerCode ?? null, partnerType: p.partnerType ?? null, odoo: p.odoo ?? null, legacy: p.legacy ?? null, hlb: p.hlb ?? null } },
    ...extra,
  });
  const regionOf = (r) => {
    const s = (r || '').toUpperCase().replace(/\s*\d+$/, '').trim();
    return { NORTH: 'NORTH', EAST: 'EAST', SOUTH: 'SOUTH', WEST: 'WEST', CENTRE: 'CENTRAL', CENTRAL: 'CENTRAL', 'SOUTH EAST': 'SOUTH_EAST', 'SOUTH WEST': 'SOUTH_WEST', 'NORTH EAST': 'NORTH_EAST', 'NORTH WEST': 'NORTH_WEST' }[s];
  };
  const hotelExtra = (h) => {
    const rep = h.salesrep?.uid ? h.salesrep : null;
    return {
      type: 'HOTEL',
      hotelInfo: { starRating: num(h.stars) || undefined, region: regionOf(h.region), zone: str(h.region) },
      salesRepUserId: rep ? uidOf(rep) : null,
      salesRepName: rep ? fullName(rep) : null,
      contactInfo: { email: str(h.email) ?? undefined, tel: str(h.tel) ?? undefined, address: str(h.address) ?? undefined, town: str(h.city) ?? undefined },
    };
  };
  // Partner ids: a HOTEL partner takes the id of its hotel and a TOUR_OPERATOR partner the id
  // of its tour operator (the export's externalId), because guests, contracts and reservations
  // point to those; every other partner (supplier, sales rep, ATS) keeps its own id.
  const kPartners = get('partners');
  const hasExternalIds = kPartners.some((p) => 'externalId' in p);
  if (kPartners.length && !hasExternalIds) warn('partners', 'export without externalId: derived from hotels and tour operators', '-');
  const firstLinks = (list) => {
    const m = new Map();
    for (const x of list) if (x.partner?.partnerId && !m.has(x.partner.partnerId)) m.set(x.partner.partnerId, x._id);
    return m;
  };
  const linked = { HOTEL: firstLinks(get('hotels')), TOUR_OPERATOR: firstLinks(get('tour-operators')) };
  const exists = { HOTEL: new Set(get('hotels').map((h) => h._id)), TOUR_OPERATOR: new Set(get('tour-operators').map((t) => t._id)) };
  const externalIdOf = (p) => {
    const t = p.partnerType;
    if (t !== 'HOTEL' && t !== 'TOUR_OPERATOR') return null;
    const id = hasExternalIds ? p.externalId : linked[t].get(p._id);
    return id && exists[t].has(id) ? id : null;
  };
  const newPartnerId = new Map(); // Kreola partner id → TOPS partner id
  const mergedPartner = new Map(); // hotel / tour-operator id → its Kreola partner record
  for (const p of kPartners) {
    const ext = externalIdOf(p);
    newPartnerId.set(p._id, ext ?? p._id);
    if (ext) mergedPartner.set(ext, p);
    else if (p.partnerType === 'HOTEL') warn('partners', 'HOTEL partner without a hotel: keeps its partner id', p._id);
    else if (p.partnerType === 'TOUR_OPERATOR') warn('partners', 'TOUR_OPERATOR partner without a tour operator: keeps its partner id', p._id);
  }
  const partnerIds = new Set();
  for (const p of kPartners) {
    if (newPartnerId.get(p._id) !== p._id) continue; // merged into its hotel / tour operator below
    put('partners', p._id, { ...base(p), ...partnerDoc(p) });
    partnerIds.add(p._id);
  }
  const nonEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  // Every hotel is a HOTEL partner with the hotel id; its HOTEL partner record, if any, is merged in
  // (partner details, with the hotel's own contact details on top).
  const hotelPartnerId = new Map(); // Kreola hotel id → TOPS partner id (the same id)
  for (const h of get('hotels')) {
    if (partnerIds.has(h._id)) { warn('partners', 'hotel id clashes with a partner id', h._id); continue; }
    const p = mergedPartner.get(h._id);
    if (!p) warn('partners', 'hotel without HOTEL partner record: created from the hotel', h._id);
    const extra = hotelExtra(h);
    const doc = partnerDoc(p ?? { name: h.name, partnerType: 'HOTEL', currency: 'MUR' }, extra);
    doc.name = str(h.name) ?? doc.name;
    if (p) doc.contactInfo = { ...partnerDoc(p).contactInfo, ...nonEmpty(extra.contactInfo) };
    doc.extensions.kreola = { ...doc.extensions.kreola, hotelId: h._id, hotelCode: h.hotelCode ?? null, partnerId: p?._id ?? null };
    put('partners', h._id, { ...base(p ?? h), ...doc });
    partnerIds.add(h._id);
    hotelPartnerId.set(h._id, h._id);
  }
  // Every tour operator (price-list holder) is a TOUR_OPERATOR partner with the tour-operator id;
  // details from its TOUR_OPERATOR partner record when merged, else from the embedded billing partner.
  const toIds = new Set();
  for (const t of get('tour-operators')) {
    if (partnerIds.has(t._id)) { warn('partners', 'tour operator id clashes with a partner id', t._id); continue; }
    const merged = mergedPartner.get(t._id);
    const p = merged ?? t.partner ?? {};
    const doc = partnerDoc({ ...p, name: t.name, partnerType: 'TOUR_OPERATOR', currency: currency(t.currency) ?? currency(p.currency) ?? 'EUR' /* no currency anywhere: EUR, as the Kreola hotel API assumes */, remarks: t.remarks, deactivated: t.deactivated }, {});
    const billing = t.partner?.partnerId ?? null;
    doc.extensions.kreola = {
      ...doc.extensions.kreola,
      tourOperatorCode: t.tourOperatorCode ?? null, tourOperatorCodeLegacy: t.tourOperatorCodeLegacy ?? null,
      billingPartnerId: billing ? newPartnerId.get(billing) ?? billing : null, partnerId: merged?._id ?? null, paymentType: t.paymentType ?? null,
    };
    put('partners', t._id, { ...base(t), ...doc });
    partnerIds.add(t._id);
    toIds.add(t._id);
  }
  // A Kreola partner reference → the TOPS partner id (hotels and tour operators: their own id).
  const partnerRef = (p) => {
    const id = p?.partnerId ? newPartnerId.get(p.partnerId) ?? p.partnerId : null;
    return id && partnerIds.has(id) ? id : null;
  };
  const partnerName = (id) => out.partners?.get(id)?.name ?? null;

  // ---- vehicle categories, vehicles, drivers, guides ----
  const vcIds = new Set();
  for (const v of get('vehicle-categories')) {
    put('vehicle-categories', v._id, { ...base(v), name: str(v.name) ?? '(no name)', capacity: num(v.capacity), extensions: { kreola: { luggage: v.luggage ?? null, capacityText: v.capacityText ?? null } } });
    vcIds.add(v._id);
  }
  const vehicleByPlate = new Map();
  const vehicleIdFor = new Map(); // `${kreolaVehicleId}|${plate}` → TOPS id
  for (const v of get('vehicles')) {
    const options = v.vehicleOptions?.length ? v.vehicleOptions : [{}];
    options.forEach((o, i) => {
      const id = i === 0 ? v._id : `${v._id}_${i}`;
      const vcId = v.vehicleCategory?.vehicleCategoryId && vcIds.has(v.vehicleCategory.vehicleCategoryId) ? v.vehicleCategory.vehicleCategoryId : null;
      const remarks = [o.brand, o.model, o.color].filter(Boolean).join(' ') + (v.partner?.name ? ` · ${v.partner.name}` : '') + (v.remarks ? ` · ${v.remarks}` : '');
      put('vehicles', id, {
        ...base(v), name: str(v.name) ?? '(no name)', plateNumber: str(o.plateNumber), vehicleCategoryId: vcId, vehicleCategoryName: vcId ? out['vehicle-categories'].get(vcId).name : null,
        capacity: num(v.vehicleCategory?.capacity), isActive: true, remarks: str(remarks.replace(/^ · /, '')),
      });
      if (o.plateNumber) vehicleByPlate.set(String(o.plateNumber).toUpperCase(), id);
      vehicleIdFor.set(`${v._id}|${o.plateNumber ?? ''}`, id);
    });
  }
  const people = (coll, list) => {
    for (const x of list) {
      const doc = { ...base(x), name: str(x.name) ?? '(no name)', phone: str(x.tel), isActive: true, remarks: str([x.remarks, x.partner?.name, x.email].filter(Boolean).join(' · ')) };
      put(coll, x._id, coll === 'drivers' ? { ...doc, licenseNumber: null, defaultVehicleId: null } : { ...doc, languages: [] });
    }
  };
  people('drivers', get('drivers'));
  people('guides', get('guides'));

  // ---- guests ----
  for (const g of get('guests-new')) {
    const toId = g.tourOperator?.tourOperatorId;
    if (!toId || !toIds.has(toId)) { skip('guests', 'tour operator not imported', g._id); continue; }
    put('guests', g._id, {
      ...base(g), name: str(g.name) ?? '(no name)', email: str(g.email), tel: str(g.tel), fileRef: str(g.fileRef), remarks: str(g.remarks),
      searchKeys: searchKeys(str(g.name) ?? '', str(g.fileRef)),
      tourOperatorId: toId, tourOperatorName: partnerName(toId),
      arrivalDate: parseDate(g.arrival?.date, true), departureDate: parseDate(g.departure?.date, true),
      arrivalLocation: str(g.arrival?.toLocation), departureLocation: str(g.departure?.fromLocation),
      pax: paxOf(g.pax),
      extensions: { kreola: { odoo: g.odoo ?? null, api: g.api ?? false, originType: g.originType ?? null } },
    });
  }

  // ---- items (supplier costs) ----
  const itemIds = new Set(get('items-new').map((i) => i._id));
  for (const i of get('items-new')) {
    const partnerId = partnerRef(i.partner);
    const virtual = i.isIndividualVirtual === true;
    if (!partnerId && !virtual) warn('items', 'no supplier: imported without one', i._id);
    const vcId = i.vehicleCategory?.vehicleCategoryId && vcIds.has(i.vehicleCategory.vehicleCategoryId) ? i.vehicleCategory.vehicleCategoryId : undefined;
    const virtualItemId = i.virtualItem?.itemId && itemIds.has(i.virtualItem.itemId) ? i.virtualItem.itemId : null;
    put('items', i._id, {
      ...base(i), documentStatus: i.deactivated ? 'INACTIVE' : 'ACTIVE',
      name: str(i.name) ?? '(no name)',
      itemCategory: ITEM_CATEGORIES.includes(i.itemCategory) ? i.itemCategory : 'ELSE',
      unitType: UNIT_TYPES.includes(i.itemType) ? i.itemType : 'UNIT',
      partnerId: partnerId ?? '', partnerName: partnerId ? partnerName(partnerId) : '',
      validities: (i.validities ?? []).map((v) => ({ from: parseDate(v.from, true), to: parseDate(v.to, true), cost: num(v.cost) })).filter((v) => v.from && v.to),
      vehicleCategoryId: vcId, vehicleCategoryName: vcId ? out['vehicle-categories'].get(vcId).name : undefined,
      virtual, virtualItemId, virtualItemName: virtualItemId ? str(i.virtualItem.name) : null,
      orderFromSupplier: i.itemPO !== false,
      extensions: { kreola: { itemCode: i.itemCode ?? null, odooCategory: i.odooCategory ?? null, legacyItemCode: i.legacyItemCode ?? null, remarks: str(i.remarks) } },
    });
  }

  // ---- products ----
  const productCategory = (c) => {
    const m = { 'INTER-HOTEL TRANSFER': 'INTER HOTEL TRANSFER', 'TRAVELLING STAFF': 'TRAVELING_STAFF' };
    const v = m[c] ?? c;
    return ITEM_CATEGORIES.includes(v) ? v : 'ELSE';
  };
  const productIds = new Set();
  for (const p of get('products-new')) {
    if (!p.transferType) warn('products', "transferType empty: set to PRIVATE", p._id);
    const priceOf = (v) => {
      const mur = (v.priceList ?? []).find((x) => x.currency === 'MUR');
      return num(mur?.price ?? v.priceMUR ?? v.price ?? v.priceList?.[0]?.price);
    };
    put('products', p._id, {
      ...base(p), documentStatus: p.deactivated ? 'INACTIVE' : 'ACTIVE',
      name: str(p.name) ?? '(no name)',
      productCategory: productCategory(p.productCategory),
      unitType: UNIT_TYPES.includes(p.unitType) ? p.unitType : 'UNIT',
      transferType: p.transferType === 'SIC' ? 'SIC' : 'PRIVATE',
      validities: (p.validities ?? []).map((v) => ({ from: parseDate(v.from, true), to: parseDate(v.to, true), price: priceOf(v) })).filter((v) => v.from && v.to),
      itemIds: (p.itemIds ?? []).filter((id) => itemIds.has(id)),
      salesRepCommission: num(p.salesRepCommPercentage), toCommission: num(p.toCommPercentage), creditCardCommission: num(p.creditCardCommPercentage),
      extensions: { kreola: { productCode: p.productCode ?? null, productGroup: p.productGroup?.name ?? null, odooCategory: p.odooCategory ?? null, productAtsId: p.productAtsId ?? null, legacyItemCode: p.legacyItemCode ?? null, remarks: str(p.remarks) } },
    });
    productIds.add(p._id);
  }

  // ---- pricelists: one per tour operator, periods from the contracts' validities ----
  const contractsByTo = new Map();
  for (const c of get('product-contracts')) {
    const toId = c.tourOperator?.tourOperatorId;
    if (!toId || !toIds.has(toId)) { skip('pricelists', 'contract of a tour operator not imported', c._id); continue; }
    if (!productIds.has(c.product?.productId)) { skip('pricelists', 'contract of a product not imported', c._id); continue; }
    (contractsByTo.get(toId) ?? contractsByTo.set(toId, []).get(toId)).push(c);
  }
  for (const [toId, contracts] of contractsByTo) {
    const periods = new Map();
    for (const c of contracts) {
      for (const v of c.validities ?? []) {
        const from = parseDate(v.from, true), to = parseDate(v.to, true);
        if (!from || !to) continue;
        const key = `${isoDay(from)}|${isoDay(to)}`;
        const p = periods.get(key) ?? periods.set(key, { validityFrom: from, validityTo: to, pricelistProducts: [] }).get(key);
        p.pricelistProducts.push({ baseProductId: c.product.productId, displayName: str(c.displayName) ?? str(c.product.name) ?? '', price: num(v.price) });
      }
    }
    const to = out.partners.get(toId);
    put('pricelists', toId, {
      ...base(contracts[0]), name: to.name, tourOperatorIds: [toId], currencyName: to.currencyName,
      periods: [...periods.values()].sort((a, b) => a.validityFrom - b.validityFrom),
    });
  }

  // ---- sales orders (totals are set after reservations and credit notes) ----
  const regroupedIds = new Set(get('regrouped-invoices').map((r) => r._id));
  const orders = new Map(); // id → { doc, k }
  for (const s of get('sales-orders')) {
    const cur = currency(s.currency);
    if (!cur) { skip('sales-orders', `currency ${s.currency?.name} not supported`, s._id); continue; }
    const partnerId = partnerRef(s.partner);
    if (!partnerId) { skip('sales-orders', 'billing partner not imported', s._id); continue; }
    const g = s.guest ?? {};
    const toId = g.tourOperator?.tourOperatorId && toIds.has(g.tourOperator.tourOperatorId) ? g.tourOperator.tourOperatorId : null;
    const finalized = s.status === 'FINALIZED' || s.status === 'SEMI_FINALIZED';
    const b = base(s);
    const fin = finalized ? { at: b.updatedAt, by: b.updatedBy, name: b.updatedByName } : null;
    const rep = s.category === 'SALES_REP' && s.created?.user?.role === 'salesrep' ? s.created.user : null;
    const doc = {
      ...b,
      orderNumber: num(s.salesOrderCode) || -1,
      status: finalized ? 'FINALIZED' : 'DRAFT',
      category: s.category === 'SALES_REP' ? 'SALESREP' : s.category === 'B2B' ? 'B2B' : 'RESERVATIONS',
      partnerId, partnerName: partnerName(partnerId),
      guestId: str(g.guestId) ?? null, guestName: str(g.name), fileRef: str(g.fileRef),
      searchKeys: searchKeys(str(g.name), str(g.fileRef)),
      tourOperatorId: toId, tourOperatorName: toId ? partnerName(toId) : null,
      guestArrivalDate: parseDate(g.arrival?.date, true), guestDepartureDate: parseDate(g.departure?.date, true),
      guestArrivalLocation: str(g.arrival?.toLocation), guestDepartureLocation: str(g.departure?.fromLocation),
      currencyName: cur, totalPrice: 0, creditedTotal: 0, remarks: str(s.remarks),
      salesRepUserId: rep ? uidOf(rep) : null, salesRepName: rep ? fullName(rep) : null,
      finalizedAt: fin?.at ?? null, finalizedBy: fin?.by ?? null, finalizedByName: fin?.name ?? null,
      // Kreola invoices went out on finalizing: don't list them as "to send" again.
      invoiceSentAt: fin?.at ?? null, invoiceSentByName: fin ? 'Kreola' : null,
      groupInvoiceId: s.regroupedInvoiceId && regroupedIds.has(s.regroupedInvoiceId) ? s.regroupedInvoiceId : null,
      extensions: { kreola: { salesOrderCode: s.salesOrderCode ?? null, status: s.status ?? null, totalAmount: num(s.totalAmount), paidBy: s.paidBy ?? null, evadays: s.evadays ?? null, hlb: s.hlb ?? null, staffTransfer: s.staffTransfer ?? null, corrections: s.corrections ?? null } },
    };
    if (doc.guestId && !out.guests?.has(doc.guestId)) warn('sales-orders', 'guest not imported: kept as name only', s._id);
    if (doc.guestId && !out.guests?.has(doc.guestId)) doc.guestId = null;
    orders.set(s._id, { doc, k: s });
  }

  // ---- trips (needed for the reservations' fulfillment) ----
  const tripsK = new Map(get('trips-new').map((t) => [t._id, t]));
  const vehicleOfTrip = (t) => {
    const plate = t.vehicle?.vehicleOption?.plateNumber;
    const vid = t.vehicle?.vehicle?.vehicleId;
    return (vid && vehicleIdFor.get(`${vid}|${plate ?? ''}`)) || (plate && vehicleByPlate.get(String(plate).toUpperCase())) || null;
  };

  // ---- reservations (transfers, excursions) ----
  const resStatus = (r, day) => {
    if (r.specialStatus?.type === 'NOSHOW') return 'NO_SHOW';
    if (r.specialStatus?.type === 'CANCELLED' || r.status === 'CANCELLED') return 'CANCELLED';
    if (r.status === 'PENDING') return 'REQUESTED';
    return day && day < ctx.today ? 'DONE' : 'CONFIRMED';
  };
  const reservations = new Map();
  for (const r of get('reservations-new')) {
    if (r.status === 'DELETED') { skip('reservations', 'deleted in Kreola', r._id); continue; }
    if (!r.salesOrderId) { skip('reservations', 'no sales order', r._id); continue; }
    const o = orders.get(r.salesOrderId);
    if (!o) { skip('reservations', 'sales order not in the export', r._id); continue; }
    const date = parseDate(r.date, true);
    const day = date ? isoDay(date) : null;
    const qty = num(r.qty) || 1;
    const f = r.formula;
    let unitPrice, discountPercent, totalPrice;
    if (f && f.totalPrice != null) {
      unitPrice = num(f.price); discountPercent = num(f.discount) || null; totalPrice = round2(num(f.totalPrice));
    } else {
      // No price formula: Kreola totalPrice is in MUR; convert to the order currency.
      totalPrice = round2(num(r.totalPrice) * crossRate('MUR', o.doc.currencyName));
      unitPrice = round2(totalPrice / qty); discountPercent = null;
      warn('reservations', 'no price formula: price converted from MUR', r._id);
    }
    const computed = round2(unitPrice * qty * (1 - (discountPercent ?? 0) / 100));
    // Turnover in MUR as Kreola reports it: the contract price at the order's own rate
    // (Kreola's reservation totalPrice is the product list price, not what the TO pays).
    const orderRate = num(o.k.currency?.rate) || rates.get(o.doc.currencyName) || 1;
    const totalPriceMUR = f && f.totalPrice != null ? round2(totalPrice * orderRate) : round2(num(r.totalPrice));
    const trip = r.tripId ? tripsK.get(r.tripId) : null;
    const rep = r.salesrep?.uid ? r.salesrep : null;
    const m = r.salesrepMeeting;
    const g = o.doc;
    put('reservations', r._id, {
      ...base(r),
      salesOrderId: r.salesOrderId,
      type: ['ARRIVAL', 'DEPARTURE', 'INTER', 'SHUTTLE', 'EXCURSION'].includes(r.direction) ? r.direction : 'EXCURSION',
      status: resStatus(r, day),
      pendingChange: null,
      fulfillment: {
        mode: trip ? 'SELF' : 'UNASSIGNED', supplierId: null, supplierName: null,
        assignedAt: trip ? base(trip).createdAt : null, assignedBy: null, assignedByName: null,
        tripId: trip ? trip._id : null, syncStatus: null, externalRef: null,
        plannedPickupTime: str(r.pickupTime), driverName: str(trip?.driver?.driver?.name),
        vehicleName: trip ? str(trip.vehicle?.vehicleOption?.plateNumber ?? trip.vehicle?.vehicle?.name) : null,
        guideName: str(trip?.guide?.guide?.name),
      },
      meeting: m || rep ? {
        salesRepUserId: rep ? uidOf(rep) : null, salesRepName: rep ? fullName(rep) : null, salesRepPhone: str(rep?.tel),
        date: parseDate(m?.dateFormat, true), time: str(m?.time), location: str(m?.location),
        language: LANGUAGES.includes((m?.language || '').toUpperCase()) ? m.language.toUpperCase() : 'EN',
        remarks: str(m?.remarks), letterPrintedAt: r.letterSent ? base(r).updatedAt : null,
      } : null,
      departureLetter: r.departureLetter ? {
        language: LANGUAGES.includes((r.departureLetter.language || '').toUpperCase()) ? r.departureLetter.language.toUpperCase() : 'EN',
        remarks: str(r.departureLetter.remarks), printedAt: null, deliveredAt: null,
      } : null,
      guestId: g.guestId, guestName: g.guestName, tourOperatorId: g.tourOperatorId,
      date, flightNumber: str(r.flightNumber), flightTime: str(r.flightTime), pickupTime: str(r.pickupTime),
      fromLocation: str(r.fromLocation), toLocation: str(r.toLocation),
      productId: r.product?.productId && productIds.has(r.product.productId) ? r.product.productId : null,
      productName: str(r.product?.name),
      qty, pax: paxOf(r.pax),
      unitPrice, priceOverridden: Math.abs(computed - totalPrice) > 0.01, discountPercent, totalPrice,
      currencyName: g.currencyName,
      hotelName: null, startDate: null, endDate: null, accommodationId: null,
      remarks: str(r.remarks),
      extensions: { kreola: { reservationCode: r.reservationCode ?? null, status: r.status, totalPriceMUR, listPriceMUR: num(r.totalPrice), orderRate, totalCost: num(r.totalCost), addons: r.addons ?? null, upgrade: r.upgrade ?? null, atsAddonCosts: r.atsAddonCosts ?? null, purchaseOrderIds: r.purchaseOrderIds ?? null } },
    });
    reservations.set(r._id, r);
  }

  // ---- accommodations → ACCOMMODATION reservations ----
  for (const a of get('accommodations')) {
    const o = a.salesOrderId ? orders.get(a.salesOrderId) : null;
    if (!o) { skip('reservations', a.salesOrderId ? 'accommodation: sales order not in the export' : 'accommodation: no sales order', a._id); continue; }
    const start = parseDate(a.dateFrom, true), end = parseDate(a.dateTo, true);
    const qty = num(a.qty) || 1;
    let total = round2(num(a.price) * qty);
    if (currency(a.currency) && currency(a.currency) !== o.doc.currencyName) {
      total = round2(total * crossRate(currency(a.currency), o.doc.currencyName));
      warn('reservations', 'accommodation in another currency than its order: converted', a._id);
    }
    const hotelId = a.hotel?.hotelId ? hotelPartnerId.get(a.hotel.hotelId) ?? null : null;
    const id = `acc_${a._id}`;
    put('reservations', id, {
      ...base(a), salesOrderId: a.salesOrderId, type: 'ACCOMMODATION',
      status: a.status === 'PENDING' ? 'REQUESTED' : end && isoDay(end) < ctx.today ? 'DONE' : 'CONFIRMED',
      pendingChange: null,
      fulfillment: { mode: 'SUPPLIER', supplierId: hotelId, supplierName: str(a.hotel?.name), assignedAt: null, assignedBy: null, assignedByName: null, tripId: null, syncStatus: null, externalRef: null, plannedPickupTime: null, driverName: null, vehicleName: null },
      guestId: o.doc.guestId, guestName: o.doc.guestName, tourOperatorId: o.doc.tourOperatorId,
      date: start, flightNumber: null, flightTime: null, pickupTime: null, fromLocation: null, toLocation: null,
      productId: null, productName: str([a.roomName, a.mealPlan].filter(Boolean).join(' · ')),
      qty, pax: paxOf(a.pax), unitPrice: round2(total / qty), priceOverridden: false, discountPercent: null, totalPrice: total,
      currencyName: o.doc.currencyName, hotelName: str(a.hotel?.name), startDate: start, endDate: end, accommodationId: null,
      remarks: str([a.remarks, a.promotion && `Promotion: ${a.promotion}`, a.mealPlanPromo].filter(Boolean).join(' · ')),
      extensions: { kreola: { totalPriceMUR: round2(total * (num(o.k.currency?.rate) || rates.get(o.doc.currencyName) || 1)), accommodationId: a._id, accommodationCode: a.accommodationCode ?? null, roomName: a.roomName ?? null, mealPlan: a.mealPlan ?? null, nights: a.nights ?? null, cost: num(a.cost), currency: a.currency ?? null, category: a.category ?? null, purchaseOrderId: a.purchaseOrderId ?? null } },
    });
  }

  // ---- credit notes ----
  const creditedByOrder = new Map();
  const creditedRes = new Set();
  for (const c of get('credit-notes')) {
    const o = orders.get(c.salesOrderId);
    if (!o) { skip('credit-notes', 'sales order not in the export', c._id); continue; }
    const lines = (c.reservations ?? []).map((r) => {
      const invoiced = round2(r.formula?.totalPrice != null ? num(r.formula.totalPrice) : num(r.totalPrice) * crossRate('MUR', o.doc.currencyName));
      const kept = r.specialStatus?.price != null ? round2(num(r.specialStatus.price)) : 0;
      creditedRes.add(r.reservationId);
      return { reservationId: r.reservationId ?? '', description: str(r.product?.name) ?? r.direction ?? 'Service', serviceDate: parseDate(r.date, true), invoicedAmount: invoiced, amount: round2(Math.max(0, invoiced - kept)) };
    });
    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    if (!lines.length) warn('credit-notes', 'no lines', c._id);
    creditedByOrder.set(c.salesOrderId, round2((creditedByOrder.get(c.salesOrderId) ?? 0) + total));
    const b = base(c);
    put('credit-notes', c._id, {
      ...b, creditNoteNumber: num(c.creditNoteCode) || -1, salesOrderId: c.salesOrderId,
      orderNumber: o.doc.orderNumber > 0 ? o.doc.orderNumber : null, guestName: o.doc.guestName, partnerName: o.doc.partnerName, currencyName: o.doc.currencyName,
      lines, total, reason: str(c.cancellationReason) ?? str(c.remarks) ?? 'Imported from Kreola', issuedAt: b.createdAt,
      extensions: { kreola: { creditNoteCode: c.creditNoteCode ?? null, status: c.status ?? null, evadays: c.evadays ?? null, hlb: c.hlb ?? null } },
    });
  }

  // ---- order totals: services still billed + what credit notes took back ----
  for (const [id, o] of orders) {
    let billed = 0;
    for (const [rid, r] of out.reservations ?? new Map()) {
      if (r.salesOrderId !== id) continue;
      const kreolaId = rid.startsWith('acc_') ? rid.slice(4) : rid;
      if (r.status !== 'CANCELLED' || creditedRes.has(kreolaId)) billed += r.totalPrice;
    }
    o.doc.creditedTotal = creditedByOrder.get(id) ?? 0;
    const kreolaTotal = o.doc.extensions.kreola.totalAmount;
    // A finalized order keeps what Kreola invoiced; drafts are recalculated in TOPS on save anyway.
    o.doc.totalPrice = o.doc.status === 'FINALIZED' && kreolaTotal > 0 ? round2(kreolaTotal) : round2(billed);
    if (Math.abs(round2(billed) - round2(kreolaTotal)) > 1) warn('sales-orders', 'services total differs from Kreola totalAmount', id);
    put('sales-orders', id, o.doc);
  }

  // ---- payments ----
  const remittanceIds = new Set(get('remittances').map((r) => r._id));
  const paymentsByRemittance = new Map();
  for (const p of get('payments')) {
    const o = orders.get(p.salesOrderId);
    if (!o) { skip('payments', 'sales order not in the export', p._id); continue; }
    const cur = currency(p.currency);
    if (!cur) { skip('payments', `currency ${p.currency?.name} not supported`, p._id); continue; }
    const rate = num(p.currency?.rate) || rates.get(cur) || 1;
    const rep = p.created?.user?.role === 'salesrep' ? p.created.user : null;
    const b = base(p);
    put('payments', p._id, {
      ...b, salesOrderId: p.salesOrderId, orderNumber: o.doc.orderNumber > 0 ? o.doc.orderNumber : null, guestName: o.doc.guestName,
      method: ['CASH', 'CARD', 'TRANSFER'].includes(p.paymentMethod) ? p.paymentMethod : 'CASH',
      currencyName: cur, amount: round2(num(p.amount)), exchangeRate: rate, amountBase: round2(num(p.amount) * rate),
      batchNumber: str(p.batchNumber), paidAt: b.createdAt, remarks: str(p.cancellationReason),
      collectedBy: rep ? uidOf(rep) : null, collectedByName: rep ? fullName(rep) : null,
      // Keep the Kreola remittance even when it is older than the export: the money was handed over.
      remittanceId: str(p.remittanceId),
      creditNoteId: p.creditNoteId && out['credit-notes']?.has(p.creditNoteId) ? p.creditNoteId : null,
      groupInvoiceId: null, groupInvoiceAmount: null,
      extensions: { kreola: { paymentCode: p.paymentCode ?? null, paymentStatus: p.paymentStatus ?? null, evadays: p.evadays ?? null, evadaysJournal: p.evadaysJournal ?? null } },
    });
    if (p.remittanceId && remittanceIds.has(p.remittanceId)) {
      (paymentsByRemittance.get(p.remittanceId) ?? paymentsByRemittance.set(p.remittanceId, []).get(p.remittanceId)).push(out.payments.get(p._id));
      out.payments.get(p._id).__id = p._id;
    }
  }

  // ---- remittances ----
  for (const r of get('remittances')) {
    const pays = paymentsByRemittance.get(r._id) ?? [];
    const cur = currency(r.currency) ?? 'MUR';
    const rep = r.created?.user ?? null;
    const paymentsTotal = round2(pays.reduce((s, p) => s + p.amount, 0));
    const amount = round2(num(r.amount));
    if (!pays.length) warn('remittances', 'none of its payments are in the export', r._id);
    const b = base(r);
    put('remittances', r._id, {
      ...b, salesRepUserId: uidOf(rep) ?? '', salesRepName: fullName(rep) ?? '',
      method: ['CASH', 'CARD', 'TRANSFER'].includes(r.paymentMethod) ? r.paymentMethod : 'CASH', currencyName: cur,
      paymentIds: pays.map((p) => p.__id), expenseIds: [],
      paymentsTotal, expensesTotal: round2(Math.max(0, paymentsTotal - amount)), amount,
      amountBase: round2(amount * (num(r.currency?.rate) || rates.get(cur) || 1)), remittedAt: b.createdAt, remarks: null,
      extensions: { kreola: { remittanceCode: r.remittanceCode ?? null, evadays: r.evadays ?? null } },
    });
  }
  for (const p of out.payments?.values() ?? []) delete p.__id;

  // ---- trips ----
  for (const t of get('trips-new')) {
    const date = parseDate(t.date, true);
    if (!date) { skip('trips', 'no date', t._id); continue; }
    // Trips keep stale copies of reservations that were moved to another trip: trust the reservation.
    const resIds = (t.reservations ?? []).map((r) => r.reservationId)
      .filter((id) => out.reservations?.get(id)?.fulfillment.tripId === t._id);
    if (!resIds.length) { skip('trips', 'none of its reservations are imported', t._id); continue; }
    const res = resIds.map((id) => out.reservations.get(id));
    const vehicleId = vehicleOfTrip(t);
    const v = vehicleId ? out.vehicles.get(vehicleId) : null;
    const driverId = t.driver?.driver?.driverId && out.drivers?.has(t.driver.driver.driverId) ? t.driver.driver.driverId : null;
    const guideId = t.guide?.guide?.guideId && out.guides?.has(t.guide.guide.guideId) ? t.guide.guide.guideId : null;
    const times = res.map((r) => r.pickupTime).filter(Boolean).sort();
    const cancelled = t.specialStatus?.type === 'CANCELLED';
    put('trips', t._id, {
      ...base(t), date, startTime: times[0] ?? null, endTime: null,
      name: `#${t.tripCode ?? ''} ${[t.pickupPlace, t.dropOffPlace].filter(Boolean).join(' → ')}`.trim(),
      vehicleId, vehicleName: v ? [v.name, v.plateNumber].filter(Boolean).join(' ') : str(t.vehicle?.vehicleOption?.plateNumber), vehicleCapacity: v?.capacity ?? null,
      driverId, driverName: str(t.driver?.driver?.name), driverPhone: str(t.driver?.driver?.tel),
      guideId, guideName: str(t.guide?.guide?.name), guidePhone: str(t.guide?.guide?.tel),
      reservationIds: resIds,
      totalPax: res.filter((r) => r.status !== 'CANCELLED').reduce((s, r) => s + (r.pax?.total ?? 0), 0),
      status: cancelled ? 'CANCELLED' : isoDay(date) < ctx.today ? 'DONE' : 'PLANNED',
      remarks: str(t.remarks),
      extensions: { kreola: { tripCode: t.tripCode ?? null, status: t.status ?? null, totalCost: num(t.totalCost), totalPrice: num(t.totalPrice), profitability: t.profitability ?? null, voucherVersion: t.voucherVersion ?? null, specialStatus: t.specialStatus ?? null } },
    });
  }
  // A reservation's trip must exist and list it.
  for (const [rid, r] of out.reservations ?? new Map()) {
    const tid = r.fulfillment.tripId;
    if (tid && !out.trips?.get(tid)?.reservationIds.includes(rid)) {
      r.fulfillment = { ...r.fulfillment, mode: 'UNASSIGNED', tripId: null, driverName: null, vehicleName: null, guideName: null };
      warn('reservations', 'trip not imported: left unassigned', tid);
    }
  }

  // ---- group invoices (Kreola regrouped invoices, all drafts) ----
  for (const ri of get('regrouped-invoices')) {
    const cur = currency(ri.Currency);
    const partnerId = partnerRef(ri.partner);
    const members = [...orders.entries()].filter(([, o]) => o.doc.groupInvoiceId === ri._id);
    if (!cur || !partnerId || !members.length) {
      skip('group-invoices', !members.length ? 'none of its orders are in the export' : 'partner or currency missing', ri._id);
      for (const [, o] of members) o.doc.groupInvoiceId = null;
      continue;
    }
    const lines = members.map(([id, o]) => {
      const orderAmount = round2(o.doc.totalPrice - o.doc.creditedTotal);
      const exchangeRate = crossRate(o.doc.currencyName, cur);
      const services = [...(out.reservations?.entries() ?? [])].filter(([, r]) => r.salesOrderId === id && r.status !== 'CANCELLED')
        .map(([, r]) => ({ date: r.date ?? r.startDate ?? null, description: r.productName ?? r.hotelName ?? r.type, amount: r.totalPrice }));
      return {
        salesOrderId: id, orderNumber: o.doc.orderNumber > 0 ? o.doc.orderNumber : null, guestName: o.doc.guestName, fileRef: o.doc.fileRef,
        arrival: o.doc.guestArrivalDate, departure: o.doc.guestDepartureDate, orderCurrency: o.doc.currencyName,
        orderAmount, exchangeRate, amount: round2(orderAmount * exchangeRate), services,
      };
    });
    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    if (Math.abs(total - num(ri.TotalIncVAT)) > 1) warn('group-invoices', 'total differs from Kreola TotalIncVAT', ri._id);
    const invoiceDate = parseDate(ri.InvoiceDate, true);
    const B = ri.Buyer ?? {};
    const b = base(ri);
    put('group-invoices', ri._id, {
      ...b, invoiceNumber: -1, status: 'DRAFT', grouping: 'MONTH',
      periodFrom: invoiceDate ? parseDate(isoDay(invoiceDate).slice(0, 8) + '01', true) : null, periodTo: invoiceDate,
      fileRef: null, partnerId, partnerName: partnerName(partnerId),
      billTo: { name: str(B.Name) ?? partnerName(partnerId), address: str([B.Address, B.Zip, B.Town].filter(Boolean).join(', ')), vatNumber: str(B.VAT), brn: str(B.BRN), email: str(B.Email) },
      currencyName: cur, ratesDate: b.createdAt, lines, salesOrderIds: lines.map((l) => l.salesOrderId),
      total, vatPercent: 15, vatAmount: round2(total - total / 1.15),
      invoiceDate, dueDate: parseDate(ri.DueDate, true), remarks: null,
      issuedAt: null, sentAt: null, sentByName: null, cancelledAt: null, cancelReason: null,
      extensions: { kreola: { regroupedInvoiceCode: ri.regroupedInvoiceCode ?? null, status: ri.regroupedInvoiceStatus ?? null, EBSKey: ri.EBSKey ?? null, Identifier: ri.Identifier ?? null, TotalIncVAT: num(ri.TotalIncVAT), TotalVAT: num(ri.TotalVAT), evadays: ri.evadays ?? null } },
    });
  }
  // Orders whose grouped invoice was skipped above were already unlinked.
  for (const [id, o] of orders) if (o.doc.groupInvoiceId && !out['group-invoices']?.has(o.doc.groupInvoiceId)) o.doc.groupInvoiceId = null;

  // ---- purchase orders ----
  const poLine = (l, supplier) => {
    const res = l.reservations?.[0] ?? l.reservation ?? null;
    const reservationId = res?.reservationId && out.reservations?.has(res.reservationId) ? res.reservationId : null;
    const itemId = l.item?.itemId && itemIds.has(l.item.itemId) ? l.item.itemId : null;
    return {
      key: reservationId && itemId ? `${reservationId}:${itemId}` : null,
      reservationId, salesOrderId: reservationId ? out.reservations.get(reservationId).salesOrderId : null,
      voucherRef: l.voucherNumber != null ? String(l.voucherNumber) : null,
      guestName: str(l.guest?.name ?? res?.guest?.name), serviceDate: parseDate(l.date, true),
      itemId, description: str(l.item?.name)?.split('\n')[0] ?? supplier,
      unitType: UNIT_TYPES.includes(l.item?.itemType) ? l.item.itemType : null,
      qty: num(l.qty) || 1, unitCost: round2(num(l.unitCost)), total: round2(num(l.totalAmount ?? num(l.qty) * num(l.unitCost))),
    };
  };
  const poDoc = (k, partnerId, lines, extra) => {
    const dates = lines.map((l) => l.serviceDate).filter(Boolean).sort((a, b) => a - b);
    const total = round2(lines.reduce((s, l) => s + l.total, 0));
    const p = out.partners.get(partnerId);
    return {
      ...base(k), supplierId: partnerId, supplierName: p.name, supplierEmail: p.contactInfo?.email ?? null,
      dateFrom: dates[0] ?? null, dateTo: dates[dates.length - 1] ?? null,
      lines, lineKeys: lines.map((l) => l.key).filter(Boolean), total,
      vatPercent: 15, vatAmount: round2(total - total / 1.15),
      remarks: null, internalRemarks: null, supplierInvoice: null, paidAt: null, paymentRef: null, cancelledAt: null, cancelReason: null,
      ...extra,
    };
  };
  let maxPo = 0;
  for (const po of get('purchase-orders')) {
    const partnerId = partnerRef(po.partner);
    const cur = currency(po.currency);
    if (!partnerId || !cur) { skip('purchase-orders', 'supplier or currency missing', po._id); continue; }
    const lines = (po.lines ?? []).map((l) => poLine(l, po.partner?.name));
    const invoiced = !!po.evadays;
    maxPo = Math.max(maxPo, num(po.purchaseOrderCode));
    put('purchase-orders', po._id, poDoc(po, partnerId, lines, {
      poNumber: num(po.purchaseOrderCode) || -1, status: invoiced ? 'INVOICED' : 'ISSUED', currencyName: cur,
      issuedAt: base(po).createdAt, remarks: str(po.remarks),
      extensions: { kreola: { purchaseOrderCode: po.purchaseOrderCode ?? null, category: po.category ?? null, vat: num(po.vat), costExcl: num(po.costExcl), totalAmount: num(po.totalAmount), evadays: po.evadays ?? null, correction: po.correction ?? null } },
    }));
    const kt = num(po.totalAmount), t = out['purchase-orders'].get(po._id).total;
    if (Math.abs(kt - t) > 1) warn('purchase-orders', 'lines total differs from Kreola totalAmount', po._id);
  }
  // Kreola's draft lines (one per reservation and item): one draft PO per supplier.
  const draftsBySupplier = new Map();
  for (const d of get('purchase-orders-draft')) {
    const partnerId = partnerRef(d.partner);
    if (!partnerId) { skip('purchase-orders', 'draft line: supplier not imported', d._id); continue; }
    if (d.purchaseOrderId) { skip('purchase-orders', 'draft line already on an issued PO', d._id); continue; }
    (draftsBySupplier.get(partnerId) ?? draftsBySupplier.set(partnerId, []).get(partnerId)).push(d);
  }
  let draftNo = maxPo;
  for (const [partnerId, list] of draftsBySupplier) {
    const lines = list.map((d) => poLine({ ...d, guest: d.reservations?.[0]?.guest }, d.partner?.name));
    put('purchase-orders', `draft_${partnerId}`, poDoc(list[0], partnerId, lines, {
      poNumber: ++draftNo, status: 'DRAFT', currencyName: currency(list[0].currency) ?? 'MUR', issuedAt: null,
      extensions: { kreola: { draftLineIds: list.map((d) => d._id), draftCodes: list.map((d) => d.purchaseOrderCode ?? null) } },
    }));
  }

  // ---- result ----
  const docs = {};
  for (const [coll, map] of Object.entries(out)) {
    docs[coll] = [...map.entries()].map(([id, data]) => ({ id, data }));
    report.counts[coll] = docs[coll].length;
  }
  report.counters = {
    salesOrders: Math.max(0, ...docs['sales-orders']?.map((d) => d.data.orderNumber) ?? [0]),
    creditNotes: Math.max(0, ...docs['credit-notes']?.map((d) => d.data.creditNoteNumber) ?? [0]),
    purchaseOrders: Math.max(0, ...docs['purchase-orders']?.map((d) => d.data.poNumber) ?? [0]),
    groupInvoices: 0,
  };
  return { docs, report };
}

function paxOf(p) {
  if (!p) return null;
  const adult = num(p.adult), child = num(p.child), infant = num(p.infant);
  return { adult, child, infant, total: num(p.total) || adult + child + infant };
}
