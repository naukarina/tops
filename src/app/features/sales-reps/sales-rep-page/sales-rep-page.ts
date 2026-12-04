import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { BehaviorSubject, Observable, combineLatest, firstValueFrom, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { AuthService } from '../../../core/auth/auth.service';
import { PermissionService } from '../../../core/auth/permission.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { NotificationService } from '../../../core/services/notification.service';
import { UserProfile } from '../../../core/models/user-profile.model';
import { Partner } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { PAYMENT_METHOD_LABELS, Payment, PaymentMethod } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { PAYMENT_STATE_LABELS, PaymentSummary, summarizePayments } from '../../payments/utils/payment-check.util';
import { SalesOrder, SalesOrderStatus } from '../../sales-orders/models/sales-order.model';
import { SalesOrderService } from '../../sales-orders/services/sales-order.service';
import { EXPENSE_CATEGORY_LABELS, Expense, Remittance } from '../models/sales-rep.model';
import {
  ExpenseService,
  RemittanceService,
  SalesRepDirectoryService,
  isSalesRep,
} from '../services/sales-rep.services';
import { ExpenseDialogComponent, ExpenseDialogData, ExpenseDialogResult } from '../expense-dialog/expense-dialog';

/** Feature key: 'user' for sales reps (their own data), 'admin' to see and manage every rep. */
export const SALES_REPS_FEATURE = 'sales-reps';

interface BookingRow {
  order: SalesOrder;
  summary: PaymentSummary;
}

/** Open payments of one method and currency (+ that currency's open expenses for cash). */
interface ReconGroup {
  key: string;
  method: PaymentMethod;
  currencyName: string;
  payments: Payment[];
  expenses: Expense[];
}

interface RepVm {
  bookings: BookingRow[];
  expenses: Expense[];
  groups: ReconGroup[];
  remittances: Remittance[];
  openTotalBase: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

@Component({
  selector: 'app-sales-rep-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTabsModule,
    ListPageComponent,
  ],
  templateUrl: './sales-rep-page.html',
  styleUrls: ['./sales-rep-page.scss'],
})
export class SalesRepPageComponent {
  private authService = inject(AuthService);
  private route = inject(ActivatedRoute);
  private salesOrderService = inject(SalesOrderService);
  private paymentService = inject(PaymentService);
  private expenseService = inject(ExpenseService);
  private remittanceService = inject(RemittanceService);
  private partnerService = inject(PartnerService);
  private notificationService = inject(NotificationService);
  private dialog = inject(MatDialog);
  readonly baseCurrency = inject(CompanySettingsService).baseCurrency;

  readonly methodLabels = PAYMENT_METHOD_LABELS;
  readonly stateLabels = PAYMENT_STATE_LABELS;
  readonly expenseLabels = EXPENSE_CATEGORY_LABELS;

  isAdmin = false;
  busy = false;
  search = '';

  /** Admins pick any rep; a rep only sees themselves. */
  reps$: Observable<UserProfile[]> = combineLatest([
    inject(SalesRepDirectoryService).salesReps$,
    inject(PermissionService).hasAccess(SALES_REPS_FEATURE, 'admin'),
  ]).pipe(
    map(([reps, admin]) => {
      this.isAdmin = admin;
      const me = this.authService.currentUserProfile;
      const visible = admin ? reps : reps.filter((r) => r.id === me?.id);
      if (!this.repId$.value) {
        // ?rep=<uid> (e.g. from the accounting page) picks that rep.
        const wanted = this.route.snapshot.queryParamMap.get('rep');
        const preferred = visible.find((r) => r.id === wanted) ?? visible.find((r) => r.id === me?.id) ?? visible[0];
        if (preferred) this.repId$.next(preferred.id);
      }
      return visible;
    }),
  );

  repId$ = new BehaviorSubject<string | null>(null);

  // Selections in the reconciliation tab, by id.
  selectedPayments = new Set<string>();
  selectedExpenses = new Set<string>();

  vm$: Observable<RepVm | null> = this.repId$.pipe(
    switchMap((repId) => {
      this.selectedPayments.clear();
      this.selectedExpenses.clear();
      if (!repId) return of(null);
      return combineLatest([
        this.salesOrderService.getBySalesRep(repId),
        this.paymentService.getByCollector(repId),
        this.expenseService.getBySalesRep(repId),
        this.remittanceService.getBySalesRep(repId),
      ]).pipe(switchMap(async ([orders, payments, expenses, remittances]) => this.build(orders, payments, expenses, remittances)));
    }),
  );

  private partners: Partner[] = [];

  constructor() {
    firstValueFrom(this.partnerService.getAll()).then(
      (p) => (this.partners = (p ?? []).sort((a, b) => a.name.localeCompare(b.name))),
    );
  }

  get isRepUser(): boolean {
    return isSalesRep(this.authService.currentUserProfile);
  }

  selectRep(id: string): void {
    this.repId$.next(id);
  }

  repName(reps: UserProfile[]): string {
    return reps.find((r) => r.id === this.repId$.value)?.displayName ?? '';
  }

  filteredBookings(vm: RepVm): BookingRow[] {
    const q = this.search.trim().toLowerCase();
    if (!q) return vm.bookings;
    return vm.bookings.filter((b) =>
      [b.order.guestName, String(b.order.orderNumber), b.order.fileRef].filter(Boolean).join(' ').toLowerCase().includes(q),
    );
  }

  // --- Expenses ---

  async addExpense(reps: UserProfile[]): Promise<void> {
    await this.editExpense(null, reps);
  }

  async editExpense(expense: Expense | null, reps: UserProfile[]): Promise<void> {
    const repId = this.repId$.value;
    if (!repId) return;
    const data: ExpenseDialogData = { expense, defaultCurrency: this.baseCurrency, partners: this.partners };
    const result: ExpenseDialogResult | undefined = await firstValueFrom(
      this.dialog.open(ExpenseDialogComponent, { data }).afterClosed(),
    );
    if (!result) return;
    await this.run(
      () =>
        this.expenseService.saveExpense(expense, {
          ...result,
          salesRepUserId: repId,
          salesRepName: this.repName(reps),
        }),
      'Expense saved.',
    );
  }

  async deleteExpense(expense: Expense): Promise<void> {
    if (!confirm(`Delete this ${expense.currencyName} ${expense.amount} expense?`)) return;
    await this.run(() => this.expenseService.deleteExpense(expense), 'Expense deleted.');
  }

  // --- Reconciliation and remittance ---

  togglePayment(id: string): void {
    if (this.selectedPayments.has(id)) this.selectedPayments.delete(id);
    else this.selectedPayments.add(id);
  }

  toggleExpense(id: string): void {
    if (this.selectedExpenses.has(id)) this.selectedExpenses.delete(id);
    else this.selectedExpenses.add(id);
  }

  toggleGroup(group: ReconGroup): void {
    const all = group.payments.every((p) => this.selectedPayments.has(p.id));
    group.payments.forEach((p) => (all ? this.selectedPayments.delete(p.id) : this.selectedPayments.add(p.id)));
  }

  groupSelectedTotal(group: ReconGroup): number {
    const pay = group.payments.filter((p) => this.selectedPayments.has(p.id)).reduce((s, p) => s + p.amount, 0);
    const exp = group.expenses.filter((e) => this.selectedExpenses.has(e.id)).reduce((s, e) => s + e.amount, 0);
    return round2(pay - exp);
  }

  groupSelectedCount(group: ReconGroup): number {
    return group.payments.filter((p) => this.selectedPayments.has(p.id)).length;
  }

  async remit(group: ReconGroup, reps: UserProfile[]): Promise<void> {
    const payments = group.payments.filter((p) => this.selectedPayments.has(p.id));
    const expenses = group.expenses.filter((e) => this.selectedExpenses.has(e.id));
    if (payments.length === 0) {
      this.notificationService.showError('Select the payments to hand over.');
      return;
    }
    const amount = this.groupSelectedTotal(group);
    const remarks = prompt(
      `Hand over ${group.currencyName} ${amount} (${this.methodLabels[group.method]}, ${payments.length} payment(s)` +
        `${expenses.length ? `, minus ${expenses.length} expense(s)` : ''})?\n\nRemarks (optional):`,
      '',
    );
    if (remarks === null) return;
    const repId = this.repId$.value!;
    await this.run(async () => {
      await this.remittanceService.createRemittance(
        { id: repId, name: this.repName(reps) },
        payments,
        expenses,
        remarks.trim() || null,
      );
      payments.forEach((p) => this.selectedPayments.delete(p.id));
      expenses.forEach((e) => this.selectedExpenses.delete(e.id));
    }, 'Remittance created.');
  }

  async undoRemittance(r: Remittance): Promise<void> {
    if (!confirm('Undo this remittance? Its payments and expenses become open again.')) return;
    await this.run(() => this.remittanceService.undoRemittance(r), 'Remittance undone.');
  }

  private async run(work: () => Promise<void>, message: string): Promise<void> {
    this.busy = true;
    try {
      await work();
      this.notificationService.showSuccess(message);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'The action failed.');
    } finally {
      this.busy = false;
    }
  }

  // --- View model ---

  private async build(
    orders: SalesOrder[],
    payments: Payment[],
    expenses: Expense[],
    remittances: Remittance[],
  ): Promise<RepVm> {
    // Rates per order currency, to compare payments in other currencies.
    const currencies = [...new Set(orders.map((o) => o.currencyName))];
    const rates = new Map<string, number>();
    await Promise.all(
      currencies.map(async (c) => rates.set(c, await this.paymentService.rateFor(c).catch(() => 1))),
    );

    const byOrder = new Map<string, Payment[]>();
    for (const p of payments) byOrder.set(p.salesOrderId, [...(byOrder.get(p.salesOrderId) ?? []), p]);

    const bookings = orders
      .filter((o) => o.status !== SalesOrderStatus.CANCELLED || (byOrder.get(o.id)?.length ?? 0) > 0)
      .map((order) => ({
        order,
        summary: summarizePayments(order, byOrder.get(order.id) ?? [], rates.get(order.currencyName) ?? 1),
      }))
      .sort((a, b) => toMillis(b.order.createdAt) - toMillis(a.order.createdAt));

    const open = payments.filter((p) => !p.remittanceId);
    const openExpenses = expenses.filter((e) => !e.remittanceId);
    const groups = new Map<string, ReconGroup>();
    for (const p of open) {
      const key = `${p.method}|${p.currencyName}`;
      const g = groups.get(key) ?? { key, method: p.method, currencyName: p.currencyName, payments: [], expenses: [] };
      g.payments.push(p);
      groups.set(key, g);
    }
    for (const g of groups.values()) {
      g.payments.sort((a, b) => a.paidAt.toMillis() - b.paidAt.toMillis());
      if (g.method === PaymentMethod.CASH) g.expenses = openExpenses.filter((e) => e.currencyName === g.currencyName);
    }

    return {
      bookings,
      expenses: [...expenses].sort((a, b) => b.date.toMillis() - a.date.toMillis()),
      groups: [...groups.values()].sort((a, b) => a.key.localeCompare(b.key)),
      remittances: [...remittances].sort((a, b) => b.remittedAt.toMillis() - a.remittedAt.toMillis()),
      openTotalBase: round2(open.reduce((s, p) => s + p.amountBase, 0) - openExpenses.reduce((s, e) => s + e.amountBase, 0)),
    };
  }
}

function toMillis(value: any): number {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return new Date(value).getTime() || 0;
}
