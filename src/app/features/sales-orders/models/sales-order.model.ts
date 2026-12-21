import { Timestamp } from '@angular/fire/firestore';

import { BaseDocument } from 'src/app/core/models/base-document.model';
import { CurrencyName } from '@core/models/currency.model';

export enum SalesOrderStatus {
  DRAFT = 'DRAFT',
  FINALIZED = 'FINALIZED',
  CANCELLED = 'CANCELLED',
}

export enum SalesOrderCategory {
  RESERVATIONS = 'RESERVATIONS',
  SALESREP = 'SALESREP',
  B2B = 'B2B',
}

/**
 * Set when someone cancels the order. The order becomes CANCELLED once all its
 * reservations are cancelled; late reservation cancellations may first need
 * the supplier's confirmation (then completedAt stays null until they are accepted).
 */
export interface SalesOrderCancellation {
  requestedAt: Timestamp;
  requestedBy: string;
  requestedByName: string;
  completedAt: Timestamp | null;
}

export interface SalesOrder extends BaseDocument {
  cancellation?: SalesOrderCancellation | null;
  // Category SALESREP: the rep who sold it (collects payments, gets commission).
  salesRepUserId?: string | null;
  salesRepName?: string | null;
  // Sum of its credit notes: what the guest/partner owes is totalPrice − creditedTotal.
  creditedTotal?: number;
  // Set when the order is finalized (ready for invoicing); cleared when reopened.
  finalizedAt?: Timestamp | null;
  finalizedBy?: string | null;
  finalizedByName?: string | null;
  // Set when the invoice (the finalized order) was sent to the guest/partner; cleared when reopened.
  invoiceSentAt?: Timestamp | null;
  invoiceSentByName?: string | null;
  // Set while the order is on a grouped invoice (draft or issued): it is invoiced there, not on its own.
  groupInvoiceId?: string | null;
  // Order details
  orderNumber: number;
  status: SalesOrderStatus;
  category: SalesOrderCategory;

  // Partner details
  partnerName: string;
  partnerId: string;

  // Guest details
  guestName: string | null; // <-- MODIFIED
  guestId: string | null; // <-- MODIFIED
  fileRef: string | null; // <-- MODIFIED
  // Word starts of the guest name and file ref, set by SalesOrderService on every save (see search-keys.ts).
  searchKeys?: string[];
  tourOperatorId: string | null; // <-- MODIFIED
  tourOperatorName: string | null; // <-- MODIFIED
  guestArrivalDate: Timestamp | null; // <-- MODIFIED
  guestDepartureDate: Timestamp | null; // <-- MODIFIED
  guestArrivalLocation: string | null; // <-- MODIFIED
  guestDepartureLocation: string | null; // <-- MODIFIED

  // Order totals (Calculated by a function or on save)
  currencyName: CurrencyName;
  totalPrice: number;

  remarks: string | null; // <-- MODIFIED
}
