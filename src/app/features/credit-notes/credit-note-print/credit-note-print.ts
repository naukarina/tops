import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { PAYMENT_METHOD_LABELS } from '../../payments/models/payment.model';
import { PaymentService } from '../../payments/services/payment.service';
import { CreditNoteService } from '../services/credit-note.service';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Printable credit note: /sales-orders/:id/credit-note/:creditNoteId. */
@Component({
  selector: 'app-credit-note-print',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule],
  template: `
    <div class="toolbar no-print">
      <button mat-flat-button color="primary" type="button" (click)="print()">
        <mat-icon>print</mat-icon> Print / save as PDF
      </button>
    </div>
    @if (vm$ | async; as vm) {
      <section class="page">
        <header class="letterhead">
          <div class="company">{{ vm.company?.name }}</div>
          <div class="company-details">
            @if (vm.company?.letterhead?.address) { <div>{{ vm.company?.letterhead?.address }}</div> }
            <div>
              @if (vm.company?.letterhead?.vatNumber) { VAT {{ vm.company?.letterhead?.vatNumber }} }
              @if (vm.company?.letterhead?.registrationNumber) { · Reg. {{ vm.company?.letterhead?.registrationNumber }} }
            </div>
          </div>
        </header>
        <div class="title-row">
          <h1>Credit note {{ vm.note.creditNoteNumber > 0 ? '#' + vm.note.creditNoteNumber : '' }}</h1>
          <div>{{ vm.note.issuedAt.toDate() | date: 'd MMMM yyyy' }}</div>
        </div>
        <div class="parties">
          <div>
            <div class="label">Guest</div>
            <div>{{ vm.note.guestName || '—' }}</div>
          </div>
          <div>
            <div class="label">Billed to</div>
            <div>{{ vm.note.partnerName || '—' }}</div>
            <div class="label">Relates to invoice {{ vm.note.orderNumber ? '#' + vm.note.orderNumber : '' }}</div>
          </div>
        </div>
        <p><span class="label">Reason:</span> {{ vm.note.reason }}</p>
        <table>
          <thead>
            <tr><th>Date</th><th>Service</th><th class="num">Invoiced</th><th class="num">Credited</th></tr>
          </thead>
          <tbody>
            @for (l of vm.note.lines; track l.reservationId) {
              <tr>
                <td class="nowrap">{{ l.serviceDate?.toDate() | date: 'dd MMM yyyy' }}</td>
                <td>{{ l.description }}</td>
                <td class="num">{{ l.invoicedAmount | number: '1.2-2' }}</td>
                <td class="num">{{ l.amount | number: '1.2-2' }}</td>
              </tr>
            }
          </tbody>
        </table>
        <div class="totals">
          <div><span>Credit excl. VAT</span><span>{{ vm.totalExcl | number: '1.2-2' }}</span></div>
          <div><span>VAT {{ vm.vatPercent }} %</span><span>{{ vm.vatAmount | number: '1.2-2' }}</span></div>
          <div class="grand"><span>Total credited {{ vm.note.currencyName }}</span><span>{{ vm.note.total | number: '1.2-2' }}</span></div>
        </div>
        @if (vm.refunds.length) {
          <h3>Refunded</h3>
          <table class="payments">
            @for (p of vm.refunds; track p.id) {
              <tr>
                <td>{{ p.paidAt.toDate() | date: 'dd MMM yyyy' }}</td>
                <td>{{ methodLabels[p.method] }}</td>
                <td class="num">{{ p.currencyName }} {{ -p.amount | number: '1.2-2' }}</td>
              </tr>
            }
          </table>
        }
        @if (vm.company?.letterhead?.invoiceFooter) {
          <footer class="footer">{{ vm.company?.letterhead?.invoiceFooter }}</footer>
        }
      </section>
    }
  `,
  styleUrls: ['../../sales-orders/pages/sales-order-print/sales-order-print.scss'],
})
export class CreditNotePrintComponent {
  private route = inject(ActivatedRoute);
  readonly methodLabels = PAYMENT_METHOD_LABELS;
  private creditNoteService = inject(CreditNoteService);
  private paymentService = inject(PaymentService);
  private company$ = inject(CompanySettingsService).company$;

  vm$ = this.route.paramMap.pipe(
    switchMap((p) =>
      combineLatest([
        this.creditNoteService.get(p.get('creditNoteId')!),
        this.paymentService.getBySalesOrder(p.get('id')!),
        this.company$,
      ]),
    ),
    map(([note, payments, company]) => {
      const v = company?.vat ?? 0;
      const vat = v > 1 ? v / 100 : v;
      const vatAmount = round2(note.total - note.total / (1 + vat));
      return {
        note,
        company,
        refunds: payments.filter((pay) => pay.creditNoteId === note.id),
        vatPercent: round2(vat * 100),
        vatAmount,
        totalExcl: round2(note.total - vatAmount),
      };
    }),
  );

  print(): void {
    window.print();
  }
}
