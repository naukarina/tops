import { Timestamp } from '@angular/fire/firestore';
import { BaseDocument } from '../../../core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';
import { PaymentMethod } from '../../payments/models/payment.model';

/** Role on users/{uid}.roles that makes a user a sales rep. */
export const SALES_REP_ROLE = 'salesrep';

export enum ExpenseCategory {
  TOUR_OPERATOR = 'TOUR_OPERATOR',
  FUEL = 'FUEL',
  GIFT = 'GIFT',
  OTHER = 'OTHER',
}

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  [ExpenseCategory.TOUR_OPERATOR]: 'Tour operator',
  [ExpenseCategory.FUEL]: 'Fuel',
  [ExpenseCategory.GIFT]: 'Gift',
  [ExpenseCategory.OTHER]: 'Other',
};

/** Money a sales rep spent out of collected cash; deducted when remitting. */
export interface Expense extends BaseDocument {
  date: Timestamp;
  category: ExpenseCategory;
  currencyName: CurrencyName;
  amount: number;
  exchangeRate: number;
  amountBase: number;
  partnerId: string | null;
  partnerName: string | null;
  remarks: string | null;

  salesRepUserId: string;
  salesRepName: string;
  remittanceId: string | null;
}

/**
 * A hand-over of collected money from a sales rep to the office: payments of
 * one method and currency, minus that currency's expenses (cash only).
 */
export interface Remittance extends BaseDocument {
  salesRepUserId: string;
  salesRepName: string;
  method: PaymentMethod;
  currencyName: CurrencyName;

  paymentIds: string[];
  expenseIds: string[];
  paymentsTotal: number; // in currencyName
  expensesTotal: number; // in currencyName
  amount: number; // paymentsTotal − expensesTotal: what is handed over
  amountBase: number;

  remittedAt: Timestamp;
  remarks: string | null;
}

/** Company settings of the sales-rep module (companies/{id}.salesReps). */
export interface SalesRepSettings {
  // Prices of sales-rep bookings come from this tour operator's pricelists.
  pricingTourOperatorId: string | null;
}
