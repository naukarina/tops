import { Injectable, inject } from '@angular/core';
import { Timestamp, collectionData, query, where } from '@angular/fire/firestore';
import { Observable, firstValueFrom, of } from 'rxjs';
import { filter, switchMap, take } from 'rxjs/operators';

import { BaseService } from '../../../core/services/base.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { CurrencyService } from '../../../core/services/currency.service';
import { CurrencyName } from '../../../core/models/currency.model';
import { Payment, PaymentMethod } from '../models/payment.model';

export interface NewPayment {
  salesOrderId: string;
  orderNumber: number | null;
  guestName: string | null;
  method: PaymentMethod;
  currencyName: CurrencyName;
  amount: number;
  batchNumber: string | null;
  paidAt: Date;
  remarks: string | null;
  collectedBy: string | null;
  collectedByName: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable({ providedIn: 'root' })
export class PaymentService extends BaseService<Payment> {
  private currencyService = inject(CurrencyService);
  private companySettings = inject(CompanySettingsService);

  constructor() {
    super('payments');
  }

  /** Payments of one sales order (companyId filter required by the Firestore rules). */
  getBySalesOrder(salesOrderId: string): Observable<Payment[]> {
    return this.companyQuery([where('salesOrderId', '==', salesOrderId)]);
  }

  /** Every payment a sales rep collected. */
  getByCollector(collectedBy: string): Observable<Payment[]> {
    return this.companyQuery([where('collectedBy', '==', collectedBy)]);
  }

  /** Payments a sales rep collected that are not handed over yet. */
  getUnremitted(collectedBy: string): Observable<Payment[]> {
    return this.companyQuery([where('collectedBy', '==', collectedBy), where('remittanceId', '==', null)]);
  }

  /** The parts of payments received on a grouped invoice. */
  getByGroupInvoice(groupInvoiceId: string): Observable<Payment[]> {
    return this.companyQuery([where('groupInvoiceId', '==', groupInvoiceId)]);
  }

  getByRemittance(remittanceId: string): Observable<Payment[]> {
    return this.companyQuery([where('remittanceId', '==', remittanceId)]);
  }

  /** Base-currency units for 1 unit of `currencyName`, from the company's current rates. */
  async rateFor(currencyName: CurrencyName): Promise<number> {
    const base = this.companySettings.baseCurrency;
    if (currencyName === base) return 1;
    const currencies = (await firstValueFrom(this.currencyService.getAll())) ?? [];
    const rate = currencies.find((c) => c.name === currencyName)?.exchangeRate;
    if (!rate) throw new Error(`No exchange rate for ${currencyName}. Add it under Currencies first.`);
    return rate;
  }

  async addPayment(p: NewPayment): Promise<void> {
    if (!p.amount) throw new Error('The amount cannot be 0.');
    const exchangeRate = await this.rateFor(p.currencyName);
    await this.commitBatch([
      this.createOp({
        ...p,
        paidAt: Timestamp.fromDate(p.paidAt),
        exchangeRate,
        amountBase: round2(p.amount * exchangeRate),
        remittanceId: null,
      } as Partial<Payment>),
    ]);
  }

  /** Changes a payment that is not remitted yet. */
  async updatePayment(payment: Payment, changes: Partial<NewPayment>): Promise<void> {
    if (payment.remittanceId) throw new Error('This payment is already remitted and cannot be changed.');
    const currencyName = changes.currencyName ?? payment.currencyName;
    const amount = changes.amount ?? payment.amount;
    const exchangeRate = currencyName === payment.currencyName ? payment.exchangeRate : await this.rateFor(currencyName);
    const { paidAt, ...rest } = changes;
    await this.commitBatch([
      this.updateOp(payment.id, {
        ...rest,
        ...(paidAt ? { paidAt: Timestamp.fromDate(paidAt) } : {}),
        exchangeRate,
        amountBase: round2(amount * exchangeRate),
      }),
    ]);
  }

  async deletePayment(payment: Payment): Promise<void> {
    if (payment.remittanceId) throw new Error('This payment is already remitted and cannot be deleted.');
    await this.commitBatch([{ kind: 'delete', ref: this.ref(payment.id), data: {} }]);
  }

  private companyQuery(constraints: ReturnType<typeof where>[]): Observable<Payment[]> {
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        if (!profile?.companyId) return of([]);
        const q = query(this.collection, where('companyId', '==', profile.companyId), ...constraints);
        return collectionData(q, { idField: 'id' }) as Observable<Payment[]>;
      }),
    );
  }
}
