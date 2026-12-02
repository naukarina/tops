import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';

/** One credited reservation; the amount can be less than its price (e.g. a cancellation fee is kept). */
export interface CreditNoteLine {
  reservationId: string;
  description: string; // product / service as on the invoice
  serviceDate: Timestamp | null;
  invoicedAmount: number; // the reservation's total on the invoice
  amount: number; // credited, 0 < amount ≤ invoicedAmount
}

/**
 * Corrects a finalized (invoiced) sales order: credits some reservations,
 * usually because they were cancelled. Numbered per company by the
 * generateCreditNoteNumber Cloud Function. Refunds are negative payments
 * pointing to the credit note (payment.creditNoteId).
 */
export interface CreditNote extends BaseDocument {
  creditNoteNumber: number; // -1 until the Cloud Function sets it
  salesOrderId: string;
  orderNumber: number | null;
  guestName: string | null;
  partnerName: string | null;
  currencyName: CurrencyName;
  lines: CreditNoteLine[];
  total: number; // sum of line amounts
  reason: string;
  issuedAt: Timestamp;
}
