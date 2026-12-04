import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { GROUP_INVOICE_STATUS_LABELS, GroupInvoice, groupInvoiceNo, round2 } from '../models/group-invoice.model';
import { GroupInvoiceService } from '../services/group-invoice.service';

/**
 * Printable grouped invoice: /accounting/group-invoices/:id/print.
 * One line per booking (guest, file ref., stay); the services of each
 * booking can be shown under it.
 */
@Component({
  selector: 'app-group-invoice-print',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, MatButtonModule, MatIconModule, MatSlideToggleModule],
  templateUrl: './group-invoice-print.html',
  styleUrls: ['../../sales-orders/pages/sales-order-print/sales-order-print.scss', './group-invoice-print.scss'],
})
export class GroupInvoicePrintComponent {
  private route = inject(ActivatedRoute);
  private service = inject(GroupInvoiceService);
  private companySettings = inject(CompanySettingsService);

  readonly statusLabels = GROUP_INVOICE_STATUS_LABELS;
  readonly invoiceNo = groupInvoiceNo;
  showServices = this.route.snapshot.queryParamMap.get('services') === '1';

  vm$ = this.route.paramMap.pipe(
    map((p) => p.get('id')!),
    switchMap((id) => combineLatest([this.service.get(id), this.companySettings.company$])),
    map(([inv, company]) => ({
      inv,
      company,
      totalExcl: round2(inv.total - inv.vatAmount),
      converted: inv.lines.some((l) => l.orderCurrency !== inv.currencyName),
    })),
  );

  print(): void {
    window.print();
  }

  period(inv: GroupInvoice): string {
    if (inv.fileRef) return `File ${inv.fileRef}`;
    if (inv.periodFrom) return inv.periodFrom.toDate().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    return '';
  }
}
