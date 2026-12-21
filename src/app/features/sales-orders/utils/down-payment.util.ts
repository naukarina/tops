import { SalesOrder, SalesOrderStatus } from '../models/sales-order.model';

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface DownPaymentStatus {
  amount: number; // asked
  received: number; // paid so far towards it (never more than amount)
  outstanding: number; // still to receive (0 when met)
  met: boolean;
  dueDate: Date | null;
  overdue: boolean; // due date passed and not met
}

/**
 * Where the down payment of a semi-finalized order stands. `paid` is what the
 * order's payments add up to in its currency (PaymentSummary.paid). Up to 1
 * unit short counts as received, as for the balance.
 * Null when the order is not semi-finalized or asks no down payment.
 */
export function downPaymentStatus(order: SalesOrder, paid: number, today = new Date()): DownPaymentStatus | null {
  const dp = order.downPayment;
  if (order.status !== SalesOrderStatus.SEMI_FINALIZED || !dp || !(dp.amount > 0)) return null;
  const received = round2(Math.min(Math.max(paid, 0), dp.amount));
  const outstanding = round2(dp.amount - received);
  const met = outstanding <= 1;
  const dueDate = dp.dueDate?.toDate() ?? null;
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return {
    amount: dp.amount,
    received,
    outstanding: met ? 0 : outstanding,
    met,
    dueDate,
    overdue: !met && !!dueDate && dueDate.getTime() < startOfToday,
  };
}

/** Why this down payment cannot be asked, or null when it can. */
export function downPaymentProblem(amount: number | null | undefined, orderTotal: number): string | null {
  if (amount == null || !(amount > 0)) return 'Enter a down payment above 0';
  if (amount > orderTotal + 0.005) return 'The down payment cannot be more than the order total';
  return null;
}
