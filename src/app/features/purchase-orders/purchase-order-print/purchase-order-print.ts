import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { round2 } from '../models/purchase-order.model';
import { PurchaseOrderService } from '../services/purchase-order.service';

/** Printable purchase order for the supplier: /purchase-orders/:id/print. */
@Component({
  selector: 'app-purchase-order-print',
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
              @if (vm.company?.letterhead?.phone) { {{ vm.company?.letterhead?.phone }} }
              @if (vm.company?.letterhead?.email) { · {{ vm.company?.letterhead?.email }} }
            </div>
            <div>
              @if (vm.company?.letterhead?.vatNumber) { VAT {{ vm.company?.letterhead?.vatNumber }} }
              @if (vm.company?.letterhead?.registrationNumber) { · Reg. {{ vm.company?.letterhead?.registrationNumber }} }
            </div>
          </div>
        </header>

        @if (vm.po.status === 'CANCELLED') { <div class="stamp">CANCELLED</div> }
        @if (vm.po.status === 'DRAFT') { <div class="stamp draft">DRAFT</div> }

        <div class="title-row">
          <h1>Purchase order {{ vm.po.poNumber > 0 ? '#' + vm.po.poNumber : '' }}</h1>
          <div>{{ (vm.po.issuedAt ?? vm.po.createdAt)?.toDate() | date: 'd MMMM yyyy' }}</div>
        </div>
        <div class="parties">
          <div>
            <div class="label">Supplier</div>
            <div>{{ vm.po.supplierName }}</div>
            @if (vm.po.supplierEmail) { <div class="muted">{{ vm.po.supplierEmail }}</div> }
          </div>
          <div>
            @if (vm.po.dateFrom) {
              <div class="label">Service dates</div>
              <div>
                {{ vm.po.dateFrom.toDate() | date: 'dd MMM yyyy' }}
                @if (vm.po.dateTo && vm.po.dateTo.toMillis() !== vm.po.dateFrom.toMillis()) {
                  – {{ vm.po.dateTo.toDate() | date: 'dd MMM yyyy' }}
                }
              </div>
            }
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Date</th><th>Voucher</th><th>Guest</th><th>Service</th>
              <th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            @for (l of vm.po.lines; track $index) {
              <tr>
                <td class="nowrap">{{ l.serviceDate?.toDate() | date: 'dd MMM yyyy' }}</td>
                <td class="nowrap">{{ l.voucherRef }}</td>
                <td>{{ l.guestName }}</td>
                <td>{{ l.description }}</td>
                <td class="num">{{ l.qty }}</td>
                <td class="num">{{ l.unitCost | number: '1.2-2' }}</td>
                <td class="num">{{ l.total | number: '1.2-2' }}</td>
              </tr>
            }
          </tbody>
        </table>

        <div class="totals">
          @if (vm.po.vatPercent) {
            <div><span>Total excl. VAT</span><span>{{ vm.totalExcl | number: '1.2-2' }}</span></div>
            <div><span>VAT {{ vm.po.vatPercent }} %</span><span>{{ vm.po.vatAmount | number: '1.2-2' }}</span></div>
          }
          <div class="grand"><span>Total {{ vm.po.currencyName }}</span><span>{{ vm.po.total | number: '1.2-2' }}</span></div>
        </div>

        @if (vm.po.remarks) { <p class="remarks"><span class="label">Remarks:</span> {{ vm.po.remarks }}</p> }
        <p class="muted small">Please quote the purchase order number and the voucher numbers on your invoice.</p>
      </section>
    }
  `,
  styleUrls: ['../../sales-orders/pages/sales-order-print/sales-order-print.scss'],
  styles: [
    `
      .stamp { display: inline-block; margin: 8px 0; padding: 2px 10px; border: 2px solid #b71c1c; color: #b71c1c; font-weight: 700; letter-spacing: 0.1em; }
      .stamp.draft { border-color: #8d6e00; color: #8d6e00; }
      .muted { color: #5f6368; }
      .small { font-size: 12px; margin-top: 24px; }
      .remarks { margin-top: 16px; white-space: pre-line; }
    `,
  ],
})
export class PurchaseOrderPrintComponent {
  private route = inject(ActivatedRoute);
  private service = inject(PurchaseOrderService);
  private company$ = inject(CompanySettingsService).company$;

  vm$ = this.route.paramMap.pipe(
    switchMap((p) => combineLatest([this.service.get(p.get('id')!), this.company$])),
    map(([po, company]) => ({ po, company, totalExcl: round2(po.total - (po.vatAmount ?? 0)) })),
  );

  print(): void {
    window.print();
  }
}
