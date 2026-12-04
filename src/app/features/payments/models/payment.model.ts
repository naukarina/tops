import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';

export enum PaymentMethod {
  CASH = 'CASH',
  CARD = 'CARD',
  TRANSFER = 'TRANSFER',
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  [PaymentMethod.CASH]: 'Cash',
  [PaymentMethod.CARD]: 'Card',
  [PaymentMethod.TRANSFER]: 'Bank transfer',
};

/**
 * Money received for (or refunded on) a sales order. Refunds are negative.
 * Amounts are kept in the currency actually paid, plus a base-currency value
 * at the rate of that day, so checks and remittances can compare them.
 */
export interface Payment extends BaseDocument {
  salesOrderId: string;
  orderNumber: number | null; // copy for lists
  guestName: string | null;

  method: PaymentMethod;
  currencyName: CurrencyName;
  amount: number; // in currencyName; negative = refund
  exchangeRate: number; // base-currency units per 1 currencyName on the payment day (1 for base currency)
  amountBase: number; // amount × exchangeRate, rounded to 2 decimals
  batchNumber: string | null; // card terminal batch / transfer reference
  paidAt: Timestamp;
  remarks: string | null;

  // Who collected it (a sales rep), for reconciliation and remittance.
  collectedBy: string | null; // user id
  collectedByName: string | null;

  remittanceId: string | null; // set once handed over to the office
  creditNoteId?: string | null; // refunds: the credit note they pay back
  groupInvoiceId?: string | null; // part of a payment received on a grouped invoice
  groupInvoiceAmount?: number | null; // that part as received, in the grouped invoice's currency (no rounding drift)
}
