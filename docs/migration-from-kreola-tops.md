# Migrating kreola-tops data into TOPS

Status: analysis, December 2026. Nothing is imported yet.

## 1. How it works

1. **Export** from kreola-tops: *Migration › Export all data* (`/migration/export-all`).
   - One JSON file per collection; collections over 5,000 documents are split into parts.
   - An optional company (DMC) filter.
   - An optional date range for guests (arrival date) and transactions.
     - Service date: reservations, accommodations, trips.
     - Creation date (`created.dateFormat`): sales orders, credit notes, payments, remittances, expenses, regrouped invoices, POs.
     - Useful for test imports of one month. The final migration should be exported without dates, so orders and their reservations stay together.
   - Date strings in Kreola come in several forms (`2026-11-07`, `2026-11-07T00:00:00`, `2026-11-07 18:45`). The import must parse all of them.
   - `export-manifest.json` with the document counts.
   - Firestore types are kept as tags: `{"$timestamp": ISO}`, `{"$ref": path}`, `{"$geo": [lat, lng]}`.
   - Every document has its id as `_id`.
2. **Import** into TOPS with a Node script using the Admin SDK (to be written). The Admin SDK:
   - bypasses the rules, which would otherwise demand the caller's `companyId` on every write;
   - keeps the original `createdAt`, `createdBy` and so on (`BaseService` would overwrite them with "now" and the importing user);
   - can set the number counters, which clients cannot.
3. **Keep the legacy document ids.**
   - Every reference can be mapped without lookup tables.
   - The import can be re-run safely: the same id overwrites the same document.
4. **Order of the runs:** the emulator first, then a test company in `kreola-tops-new`, then the real company.
   - After each run, compare the counts and totals with the manifest (see §6).

## 2. Companies and users

| kreola-tops | TOPS | Notes |
|---|---|---|
| `dmc` string on every document (`KREOLA`, `KLIK MORIS`, `HELLO ISLANDS`, `SOLIS`, `MY HOLIDAYS`, `ATS`) | `companies/{id}`, plus `companyId` and `companyName` on every document | **Decision needed:** KREOLA as the `PLANNING` company, and the others as `DMC` companies with `planningCompanyId` = Kreola? Or are some of them sub-DMCs (`companies.subDmcs`, `partner.subDmc`)? |
| `settings/dmcSettings` | `companies` | Only the names and the `topsMember` flag |
| `currencies` (`rate` = MUR per unit) | `currencies` (`exchangeRate` = base units per unit) | Same meaning: copy `rate` to `exchangeRate`. Skip MUR (the base currency). CAD exists in Kreola but not in TOPS `CurrencyName`. |
| `userprofiles/{uid}` | Firebase Auth users, plus `users/{uid}` | Use `firebase auth:export` (kreola-1bdef) and then `firebase auth:import` (kreola-tops-new) with the hash parameters. This keeps the uids **and the passwords**, so nobody has to reset. Map `role`/`modules` to `roles` (`salesrep`, `superadmin`) and `permissions` per feature key. `firstname + lastname` becomes `displayName`. |
| `codes/*` | `companies/{id}/counters/*` | Set after the import: see §5 |
| `features` | Created by hand per company | The menu entries |

## 3. Master data

| kreola-tops | TOPS | Mapping | Gaps / decisions |
|---|---|---|---|
| `partners` | `partners` | **Ids:** a HOTEL partner takes its hotel id and a TOUR_OPERATOR partner its tour-operator id (the export's `externalId`, from Migration › Export all); SUPPLIER, SALES_REP and ATS partners, and HOTEL/TOUR_OPERATOR partners without a hotel or tour operator, keep their partner id. Every reference to a partner (orders, items, purchase orders, group invoices…) is redirected to the new id. The partner fields become `contactInfo`; `brn`/`vat`/`isVat` become `taxinfo`; `currency` becomes `currencyName`; `deactivated`/`status` become `isActive`. Keep `odoo` and `legacy` in `extensions.kreola`. | ATS has no type of its own in TOPS: SUPPLIER plus `companies.extensions.ats.partnerId`. |
| `tour-operators` (each with a `partner` copy) | `partners` type TOUR_OPERATOR | Use the **tour-operator id**, because guests, reservations and contracts point to it. The address comes from the embedded partner. | Its TOUR_OPERATOR partner record (the one whose `externalId` is this tour operator) is merged into it, not imported a second time; tour operators sharing one partner each keep their own document. `paymentType` and `validities` are not in TOPS (keep them in `extensions`). |
| `hotels` (each with a `partner` copy and a `salesrep`) | `partners` type HOTEL | Use the hotel id. `stars` becomes `hotelInfo.starRating`, `region` becomes `hotelInfo.region` (upper case), `salesrep.uid` becomes `salesRepUserId`. | Its HOTEL partner record is merged into it (partner details, hotel contact details on top); hotels without one are created from the hotel. `hotels-alias` (name matching for the API imports) has no place in TOPS. |
| `vehicle-categories` | `vehicle-categories` | `name`, `capacity` | `luggage` and `capacityText` are dropped |
| `items-new` | `items` | `itemType` becomes `unitType`; `partner` becomes `partnerId`/`partnerName`; `vehicleCategory` becomes its id; `virtualItem` becomes `virtualItemId`; `isIndividualVirtual` becomes `virtual`; `itemPO` becomes `orderFromSupplier`; `validities.from/to` (strings) become Timestamps, with `cost`. | **VAT:** Kreola keeps `cost`, `vat` and `costExcl`, while TOPS has one `cost`. Decide whether to import costs incl. or excl. VAT. `odooCategory` (Sage/Odoo cost-of-sales account) is lost: keep it in `extensions`. |
| `products-new` | `products` | `items[]`/`itemIds` become `itemIds`; the `…CommPercentage` fields become `salesRepCommission`/`toCommission`/`creditCardCommission`; `productAtsId` becomes `extensions.ats`. | **Category values differ:** Kreola has `INTER-HOTEL TRANSFER`, `TRAVELLING STAFF`, `ACCOMMODATION`, `COMPLIMENTARY`, `GIFT CARD`, `HANDLING FEE`, `BABY SEAT`; TOPS has `INTER HOTEL TRANSFER` and `TRAVELING_STAFF`, and none of the other five. **`transferType: NO`** doesn't exist in TOPS. **Prices:** Kreola has `validities[].priceList[]` per currency, TOPS one `price` per validity (MUR). `productGroup` has no equivalent. |
| `product-groups-new` | none | | Not needed unless the groups are used for reporting |
| `product-contracts` (one doc per tour operator × product, with `validities`) | `pricelists` (per tour operator(s): `periods[]` → `pricelistProducts[]`) | Group by tour operator, then by validity period. `displayName`; price in the tour-operator currency (`priceInCurrency`). | Contracts with different validity dates per product make many small periods. Check what one real tour operator looks like before writing this step. |
| `vehicles` (`vehicleOptions[]` = plates) | `vehicles` (one plate per vehicle) | One TOPS vehicle per `vehicleOption`; `vehicleCategory` becomes its id; `capacity` comes from the category. | `own` and `partner` (a supplier's vehicle) have no field in TOPS. |
| `drivers` | `drivers` | `tel` becomes `phone`; `remarks` | `email`, `employee` and `partner` are dropped |
| `guides` | `guides` | `tel` becomes `phone`; `languages: []` | Same as drivers |
| `guests-new` | `guests` | `tourOperator` becomes `tourOperatorId`/`tourOperatorName`; `arrival.date`/`departure.date` (strings) become Timestamps; `arrival.toLocation` becomes `arrivalLocation`, `departure.fromLocation` becomes `departureLocation`; `pax` | `apiDetails`, `odoo` and `originType` go to `extensions` |
| `flights-csv15` | `flights` | Different model (seasonal schedules in TOPS) | Not migrated: import the season schedules again |
| `addons` | `addons` | | Add-ons module (`features/add-ons`). Kreola `price`/`priceExcl`/`vat` are dropped: add-ons never change the sales order total. Kreola `qtyRule` PER_PAX → PER_PERSON; `onDeparture` → `reservationTypes`. A supplier must be set or the reservation's fulfillment supplier is used. |

## 4. Transactions

### Sales orders (`sales-orders` → `sales-orders`)
- **Direct fields:**
  - `salesOrderCode` → `orderNumber` (keep the number).
  - `category`: `SALES_REP` → `SALESREP`.
  - `partner`, `guest` and `currency` copies → their ids and names.
  - `regroupedInvoiceId` → `groupInvoiceId`.
- **Status (decision needed):**
  - `PENDING` and `UPDATED` → `DRAFT`.
  - `FINALIZED`, `SEMI_FINALIZED` and `CLOSED` → `FINALIZED`.
  - What does `CLOSED` mean in practice?
- **Totals:**
  - Recalculate `totalPrice` from the imported reservations; it should equal `totalAmount`. Report any differences.
  - `creditedTotal` = the sum of the order's credit notes.
- **Fiscal fields:** `hlb` (MRA e-invoice identifier and QR code) and `evadays` (Odoo invoice) → `extensions.kreola`. They must not be lost, because they are the legal record.
- **Gaps:**
  - `corrections[]`.
  - `paidBy` (KREOLA / TOUR_OPERATOR / GUEST).
  - `staffTransfer`.
  - `lineItems` (rebuilt from the reservations).

### Reservations (`reservations-new` → `reservations`)

**Fields:**
- `direction` → `type`.
- `date` (string) → a Timestamp at 00:00 local.
- `product` → `productId`/`productName`.
- `formula.price` → `unitPrice`; `formula.discount` → `discountPercent`.
- `totalPrice`; `pax`; `qty`; `flightNumber`/`flightTime`/`pickupTime`; `fromLocation`/`toLocation`; `remarks`.
- `salesrep` and `salesrepMeeting` → `meeting`.
- `departureLetter`.
- `vehicle`, `driver` and `guide` → `fulfillment`, with the names copied from the trip (`mode: SELF` when planned by Kreola, `SUPPLIER` when a supplier vehicle is used).
- Always set `pendingChange: null` and a `fulfillment` (see the tops data-model notes).

**Status:**

| Kreola | TOPS |
|---|---|
| `PENDING` | `REQUESTED` |
| `PLANNED`, `CONFIRMED` | `CONFIRMED` |
| `CLOSED`, `VALIDATED` | `DONE` |
| `CANCELLED` | `CANCELLED` |
| `specialStatus.type = NOSHOW` | `NO_SHOW` |
| `DELETED` | not imported |

**Decisions needed:**
- **Reservations without a sales order.** TOPS requires `salesOrderId`. Kreola has reservations planned for other DMCs (`plannedByDmc`, `ats`) and some that were never invoiced. Should they be imported into the other company, given a generated draft sales order per guest, or left out?
- **Costs.** `cost`, `totalCost`, `addonCost` and `upgradeCost` live on the Kreola reservation. In TOPS, costs come from `itemChoices[].unitCost` and purchase orders. Keep the Kreola values in `extensions.kreola` so profit reports on old data stay possible.
- **Add-ons and upgrades.** Kreola `addons[]` (`type`, `name`, `cost`, `qty`) maps to `reservation.addons[]` (`addOnId`/`code` = Kreola `type`, `name`, `unitCost` = `cost`, `qty`). `upgrade` has no equivalent.
- **Pending changes.** Import only the open requests from `reservations-pending` (`pendingTypeStatus = PENDING`) as `pendingChange`. Decided ones can optionally go to the `changes` subcollection as history.

### Accommodations (`accommodations` → `reservations` type ACCOMMODATION)
- Kreola accommodations are hotel stays that were sold. The TOPS `accommodations` collection is something else (quotations from the Kreola hotel API).
- Mapping:
  - `hotel.name` → `hotelName`.
  - `dateFrom`/`dateTo` → `startDate`/`endDate`.
  - `totalPrice`.
  - `fulfillment = { mode: SUPPLIER, supplierName: hotelName }`.
- **Gaps:** `roomName`, `mealPlan`, `promotion` and `nights` go to `remarks` / `extensions`.

### Trips (`trips-new` → `trips`)
- **Fields:**
  - `date` → a Timestamp at exactly 00:00 (queried with `==`).
  - The `vehicle`, `driver` and `guide` copies → their ids, names and phones.
  - `reservations[]` (full copies) → `reservationIds`, in the same order.
  - `totalPax` is recalculated.
- **Status:**
  - `PENDING`, `PLANNED` and `CONFIRMED` → `PLANNED`.
  - `CLOSED` and `VALIDATED` → `DONE`.
  - `DELETED` is not imported.
  - `specialStatus.CANCELLED` → `CANCELLED`.
- **Gaps:**
  - `tripCode` (TOPS trips have no number; put it in `name`, e.g. `T-1234`).
  - Costs (`totalCost`, `totalEstimatedCost`, `profitability`).
  - `additionalItems`, `voucherVersion`, `sent`.
  - The taxi / no-show supplier costs.

### Credit notes (`credit-notes` → `credit-notes`)
- `creditNoteCode` → `creditNoteNumber`.
- `reservations[]` → `lines[]` (`reservationId`, description, `serviceDate`, `invoicedAmount`, `amount`); `total` = the sum.
- `cancellationReason` → `reason`.
- The `orderNumber`, `guestName`, `partnerName` and `currencyName` copies come from the order.
- `hlb`/`evadays` (fiscal) → `extensions.kreola`.
- **Check:** how the amount credited per reservation is stored in Kreola. A line's amount must not exceed what was invoiced.

### Payments (`payments` → `payments`)
- **Fields:**
  - `paymentMethod` → `method`.
  - `currency` → `currencyName`; `currency.rate` → `exchangeRate`; `amountBase` = amount × rate.
  - `batchNumber`; `created.date` → `paidAt`.
  - `salesOrderId`, `orderNumber` (from the order), `creditNoteId`.
- **Collected by:**
  - When the payment was made by a sales rep (`created.user.role = salesrep`): `collectedBy` = their uid.
  - Otherwise `null`.
  - `remittanceId` is the real id or **explicitly `null`**.
- **Gaps:**
  - `paymentCode` (TOPS payments have no number; keep it in `extensions`).
  - The `evadays` journal and sent flag.
  - The `isSplit` and pax split.

### Remittances and expenses (`remittances`, `expenses` → same names)
- Remittances: `payments[]`/`expenses[]` copies → `paymentIds`/`expenseIds`; the totals are recalculated.
- Expenses: `expenseCategory` → `category`; `partner` → `partnerId`.
- The sales rep comes from `created.user`.
- **Gap:** `remittanceCode`.

### Regrouped invoices (`regrouped-invoices` → `group-invoices`)
- **Fields:**
  - `regroupedInvoiceCode` → `invoiceNumber`. Kreola's numbers are not prefixed, so **decide** whether TOPS shows them as `G-n` or continues the Kreola series.
  - `regroupedInvoiceStatus`: `DRAFT` → `DRAFT`, `FINALIZED` → `ISSUED`.
  - `Buyer` → `billTo`.
  - `InvoiceDate`/`DueDate` → Timestamps.
  - `TotalIncVAT` → `total`; `TotalVAT` → `vatAmount`.
  - `lines[]` are rebuilt per sales order: the orders whose `regroupedInvoiceId` is this invoice.
  - `InvoiceContent` (MRA line format) and the `hlb` e-invoice ids → `extensions.kreola`.

### Purchase orders (`purchase-orders`, `purchase-orders-draft` → `purchase-orders`)
- **Fields:**
  - `purchaseOrderCode` → `poNumber`.
  - `partner` → `supplierId`, `supplierName`, `supplierEmail`.
  - `lines[]` → `lines` (`qty`, `unitCost`, `total`, `serviceDate` from `date`, `itemId`, `description` = the item name, `voucherRef` from `voucherNumber`).
  - `dateFrom`/`dateTo` = the min/max of the line dates.
- **Status:** the drafts collection → `DRAFT`; the issued collection → `ISSUED`, or `INVOICED` when `evadays.odoo` is set. Kreola has no "paid" state.
- **Gaps:**
  - `correction` (plus or minus an amount).
  - `category` (HOTEL / ATS / SUPPLIER).
  - The VAT split (`vat`, `costExcl`) against TOPS VAT on the total.
  - `superPurchaseOrderId`.
  - `lineKeys` is built from `reservationId:itemId`.

## 5. Numbers (counters)

The import writes the real numbers: `orderNumber`, `creditNoteNumber`, `poNumber` and `invoiceNumber`, all > 0. The numbering functions in TOPS keep a number that is already set. The catch: the first imported document creates the counter from the documents imported **so far**. So, after the import, write with the Admin SDK:

```
companies/{cid}/counters/salesOrders    = { currentValue: max(orderNumber) }
companies/{cid}/counters/creditNotes    = { currentValue: max(creditNoteNumber) }
companies/{cid}/counters/purchaseOrders = { currentValue: max(poNumber) }
companies/{cid}/counters/groupInvoices  = { currentValue: max(invoiceNumber) }
```

Or take the values from Kreola's `codes/*` documents, whichever is higher.

**Fiscal series:** if one Kreola series covers several DMCs (`codes/sales-order` is global), each new TOPS company continues from the global maximum. Check that this is acceptable to the MRA.

## 6. Checks after each import run

- The number of documents per collection equals the manifest, minus what was deliberately skipped (DELETED and so on).
- Per sales order:
  - `totalPrice` equals the sum of its non-cancelled reservations, and equals Kreola's `totalAmount`.
  - Its balance (`totalPrice − creditedTotal − payments`) equals Kreola's `paymentStatus`.
- Every reference resolves: `partnerId`, `guestId`, `productId`, `salesOrderId`, `tripId`, `remittanceId`, `itemIds`, `vehicleCategoryId`.
- Each trip's `reservationIds` matches its reservations' `fulfillment.tripId`.
- The counters are at least the highest imported number.
- In the app: a sales order, its invoice print, a trip on the planning page, the accounting lists and a remittance all look right.

## 7. Not migrated

- Logs: `evadays-logs`, `hlb-logs-*`, `odoo-*`, `gs-logs-*`.
- The API staging collections: `api-*`, `reservations-exotismes`/`-promosejours`/`-kreolaweb`, `guests-*`.
- `cache/*`, `sales-order-finalized-partners`, the product-contract restore snapshots.
- The old pre-"-new" collections.
- The Realtime Database logs.
- Firebase Storage: nothing to migrate (no stored files).

## 8. Missing in TOPS (to build or decide before go-live)

1. **MRA e-invoicing (HLB) and the Odoo/Evadays accounting sync.** Kreola sends invoices, credit notes, payments and POs; TOPS has no integration yet. At minimum, the old fiscal identifiers must stay visible on the migrated documents.
2. Product **upgrades** (add-ons are covered by the Add-ons module; they will later come from ATS via its API).
3. **Cost and profitability on reservations and trips.** Supplier costs only exist through POs in TOPS.
4. **Sales-order corrections** and PO corrections.
5. **Product categories and `transferType: NO`** (see §3).
6. **Multi-currency product prices.**
7. **Hotel aliases** for the API imports (Exotismes, Promosejours, Kreola web, Hello Islands, Solis).
8. **Product groups** (reporting only?).

## 9. Next steps

1. Decide the open points: company layout (§2); sales-order status mapping and reservations without a sales order (§4); VAT on costs (§3); the invoice number series (§4–5).
2. Export once (Migration › Export all data, all companies) and keep the files.
3. Write the import script, one step per collection in the order of §2–4, with a dry-run report. Run it on the emulator.
4. Run it on a test company in `kreola-tops-new` and do the checks of §6.
5. Freeze kreola-tops, export again, import for real, set the counters, then switch.
