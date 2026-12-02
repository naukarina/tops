import { Payment, PaymentMethod } from '../models/payment.model';

export enum PaymentState {
  UNPAID = 'UNPAID',
  PARTLY_PAID = 'PARTLY_PAID',
  PAID = 'PAID',
  OVERPAID = 'OVERPAID',
}

export const PAYMENT_STATE_LABELS: Record<PaymentState, string> = {
  [PaymentState.UNPAID]: 'Unpaid',
  [PaymentState.PARTLY_PAID]: 'Partly paid',
  [PaymentState.PAID]: 'Paid',
  [PaymentState.OVERPAID]: 'Overpaid',
};

export interface PaymentSummary {
  state: PaymentState;
  total: number; // amount due: order total minus credit notes, in the order currency
  paid: number; // payments converted to the order currency
  balance: number; // total − paid (negative = overpaid)
  warnings: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Compares an order's payments with its total, in the order currency.
 * Payments in another currency are converted through the base currency:
 * amountBase / rate of the order currency. `orderRate` is that rate
 * (base-currency units per 1 order-currency unit; 1 when the order is in the base currency).
 * Up to 1 unit of difference counts as paid (rounding of cash and conversions).
 */
export function summarizePayments(
  order: { totalPrice: number; currencyName: string; creditedTotal?: number },
  payments: Payment[],
  orderRate: number,
): PaymentSummary {
  const paid = round2(
    payments.reduce(
      (sum, p) => sum + (p.currencyName === order.currencyName ? p.amount : p.amountBase / (orderRate || 1)),
      0,
    ),
  );
  const total = round2((order.totalPrice ?? 0) - (order.creditedTotal ?? 0));
  const balance = round2(total - paid);

  let state: PaymentState;
  if (Math.abs(balance) <= 1) state = paid === 0 && total !== 0 ? PaymentState.UNPAID : PaymentState.PAID;
  else if (balance < 0) state = PaymentState.OVERPAID;
  else state = paid <= 0 ? PaymentState.UNPAID : PaymentState.PARTLY_PAID;

  const warnings: string[] = [];
  for (const p of payments) {
    const label = `${p.method.toLowerCase()} ${p.currencyName} ${p.amount}`;
    if ((p.method === PaymentMethod.CARD || p.method === PaymentMethod.TRANSFER) && !p.batchNumber) {
      warnings.push(`Missing batch/reference number on ${label}`);
    }
    if (p.method === PaymentMethod.CASH && p.batchNumber) {
      warnings.push(`Cash payment with a batch number (${label}): check the method`);
    }
    if (p.currencyName !== order.currencyName) {
      warnings.push(`Paid in ${p.currencyName}, order in ${order.currencyName} (${label})`);
    }
  }
  return { state, total, paid, balance, warnings };
}
