import { Injectable, inject } from '@angular/core';
import { Timestamp, collectionData, query, where } from '@angular/fire/firestore';
import { Observable, of } from 'rxjs';
import { filter, map, switchMap, take } from 'rxjs/operators';

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { UserProfile } from '../../../core/models/user-profile.model';
import { UserService } from '../../users/services/user.service';
import { Payment, PaymentMethod } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { Expense, Remittance, SALES_REP_ROLE } from '../models/sales-rep.model';

const round2 = (n: number) => Math.round(n * 100) / 100;

export function isSalesRep(profile: Pick<UserProfile, 'roles'> | null | undefined): boolean {
  return !!profile?.roles?.includes(SALES_REP_ROLE);
}

/** The company's sales reps (users with the 'salesrep' role). */
@Injectable({ providedIn: 'root' })
export class SalesRepDirectoryService {
  private userService = inject(UserService);

  readonly salesReps$: Observable<UserProfile[]> = this.userService.getAll().pipe(
    map((users) =>
      users
        .filter((u) => isSalesRep(u) && u.isActive !== false)
        .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? '')),
    ),
  );
}

@Injectable({ providedIn: 'root' })
export class ExpenseService extends BaseService<Expense> {
  private paymentService = inject(PaymentService);

  constructor() {
    super('expenses');
  }

  getBySalesRep(salesRepUserId: string): Observable<Expense[]> {
    return this.companyQuery([where('salesRepUserId', '==', salesRepUserId)]);
  }

  getUnremitted(salesRepUserId: string): Observable<Expense[]> {
    return this.companyQuery([where('salesRepUserId', '==', salesRepUserId), where('remittanceId', '==', null)]);
  }

  async saveExpense(
    existing: Expense | null,
    data: Pick<Expense, 'category' | 'currencyName' | 'amount' | 'partnerId' | 'partnerName' | 'remarks' | 'salesRepUserId' | 'salesRepName'> & { date: Date },
  ): Promise<void> {
    if (existing?.remittanceId) throw new Error('This expense is already remitted and cannot be changed.');
    const exchangeRate = await this.paymentService.rateFor(data.currencyName);
    const payload = {
      ...data,
      date: Timestamp.fromDate(data.date),
      exchangeRate,
      amountBase: round2(data.amount * exchangeRate),
    };
    await this.commitBatch([
      existing ? this.updateOp(existing.id, payload) : this.createOp({ ...payload, remittanceId: null } as Partial<Expense>),
    ]);
  }

  async deleteExpense(expense: Expense): Promise<void> {
    if (expense.remittanceId) throw new Error('This expense is already remitted and cannot be deleted.');
    await this.commitBatch([{ kind: 'delete', ref: this.ref(expense.id), data: {} }]);
  }

  private companyQuery(constraints: ReturnType<typeof where>[]): Observable<Expense[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(this.collection, where('companyId', '==', profile.companyId), ...constraints);
        return collectionData(q, { idField: 'id' }) as Observable<Expense[]>;
      }),
    );
  }
}

@Injectable({ providedIn: 'root' })
export class RemittanceService extends BaseService<Remittance> {
  constructor() {
    super('remittances');
  }

  getBySalesRep(salesRepUserId: string): Observable<Remittance[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(
          this.collection,
          where('companyId', '==', profile!.companyId),
          where('salesRepUserId', '==', salesRepUserId),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Remittance[]>;
      }),
    );
  }

  /**
   * Hands payments (one method, one currency) and, for cash, that currency's
   * expenses over to the office: creates the remittance and marks every
   * payment and expense with it, in one batch.
   */
  async createRemittance(
    rep: { id: string; name: string },
    payments: Payment[],
    expenses: Expense[],
    remarks: string | null,
  ): Promise<void> {
    if (payments.length === 0) throw new Error('Select at least one payment.');
    const { method, currencyName } = payments[0];
    if (payments.some((p) => p.method !== method || p.currencyName !== currencyName)) {
      throw new Error('A remittance holds one payment method and one currency. Filter the selection first.');
    }
    if (payments.some((p) => p.remittanceId) || expenses.some((e) => e.remittanceId)) {
      throw new Error('Some of the selected items are already remitted.');
    }
    if (expenses.length && method !== PaymentMethod.CASH) {
      throw new Error('Expenses can only be deducted from a cash remittance.');
    }
    if (expenses.some((e) => e.currencyName !== currencyName)) {
      throw new Error(`Only ${currencyName} expenses can be deducted from a ${currencyName} remittance.`);
    }

    const paymentsTotal = round2(payments.reduce((s, p) => s + p.amount, 0));
    const expensesTotal = round2(expenses.reduce((s, e) => s + e.amount, 0));
    const amount = round2(paymentsTotal - expensesTotal);
    const rate = payments[0].exchangeRate || 1;

    const ref = this.newRef();
    const ops: BatchWriteOp[] = [
      this.createOp(
        {
          salesRepUserId: rep.id,
          salesRepName: rep.name,
          method,
          currencyName,
          paymentIds: payments.map((p) => p.id),
          expenseIds: expenses.map((e) => e.id),
          paymentsTotal,
          expensesTotal,
          amount,
          amountBase: round2(amount * rate),
          remittedAt: Timestamp.now(),
          remarks,
        },
        ref,
      ),
      ...payments.map((p) => this.otherUpdate('payments', p.id, { remittanceId: ref.id })),
      ...expenses.map((e) => this.otherUpdate('expenses', e.id, { remittanceId: ref.id })),
    ];
    await this.commitBatch(ops);
  }

  /** Undoes a remittance: its payments and expenses become open again. */
  async undoRemittance(remittance: Remittance): Promise<void> {
    await this.commitBatch([
      { kind: 'delete', ref: this.ref(remittance.id), data: {} },
      ...remittance.paymentIds.map((id) => this.otherUpdate('payments', id, { remittanceId: null })),
      ...remittance.expenseIds.map((id) => this.otherUpdate('expenses', id, { remittanceId: null })),
    ]);
  }

  private otherUpdate(collectionName: string, id: string, data: Record<string, unknown>): BatchWriteOp {
    return { ...this.updateOp(id, data), ref: this.refIn(collectionName, id) };
  }
}
