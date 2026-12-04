import { Component, inject } from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable, map } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent, DropdownFilter } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import {
  GROUPING_LABELS,
  GROUP_INVOICE_STATUS_LABELS,
  GroupInvoice,
  groupInvoiceNo,
} from '../models/group-invoice.model';
import { GroupInvoiceService } from '../services/group-invoice.service';

type Row = GroupInvoice & { number: string; statusLabel: string; period: string; sent: string };

@Component({
  selector: 'app-group-invoice-list',
  standalone: true,
  imports: [CommonModule, RouterModule, MatButtonModule, MatIconModule, ListPageComponent, DataTableComponent],
  providers: [DatePipe, DecimalPipe],
  template: `
    <app-list-page>
      <div class="toolbar">
        <a mat-stroked-button routerLink="/accounting"><mat-icon>arrow_back</mat-icon> Accounting</a>
      </div>
      <app-data-table featureName="accounting" [dataInput]="rows$" [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns" [enableFilter]="true" [enableSort]="true"
        [enablePaginator]="true" [pageSizeOptions]="[20, 50, 100]" filterPlaceholder="Search partner, number, file..."
        [dropdownFilters]="dropdownFilters" [editRoute]="editRoute" title="Grouped invoices"
        newRoute="/accounting/group-invoices/new" newButtonText="New grouped invoices">
      </app-data-table>
    </app-list-page>
  `,
  styles: [`.toolbar { display: flex; margin-bottom: 8px; }`],
})
export class GroupInvoiceListComponent {
  private datePipe = inject(DatePipe);
  private numberPipe = inject(DecimalPipe);

  rows$: Observable<Row[]> = inject(GroupInvoiceService)
    .getAll()
    .pipe(
      map((list) =>
        list
          .map((inv) => ({
            ...inv,
            number: groupInvoiceNo(inv),
            statusLabel: GROUP_INVOICE_STATUS_LABELS[inv.status] ?? inv.status,
            period: inv.fileRef ? `File ${inv.fileRef}` : inv.periodFrom ? this.datePipe.transform(inv.periodFrom.toDate(), 'MMMM yyyy')! : GROUPING_LABELS[inv.grouping],
            sent: inv.sentAt ? this.datePipe.transform(inv.sentAt.toDate(), 'dd MMM yyyy')! : '',
          }))
          // Drafts first, then newest number first.
          .sort((a, b) => (b.invoiceNumber > 0 ? b.invoiceNumber : Infinity) - (a.invoiceNumber > 0 ? a.invoiceNumber : Infinity)),
      ),
    );

  displayedColumns = ['number', 'partnerName', 'period', 'orders', 'total', 'statusLabel', 'sent', 'actions'];

  columnDefs: ColumnDefinition<Row>[] = [
    { columnDef: 'number', header: 'Invoice', cell: (r) => r.number, isSortable: true },
    { columnDef: 'partnerName', header: 'Partner', cell: (r) => r.partnerName, isSortable: true },
    { columnDef: 'period', header: 'Month / file', cell: (r) => r.period, isSortable: false },
    { columnDef: 'orders', header: 'Orders', cell: (r) => r.lines?.length ?? 0, isSortable: false },
    {
      columnDef: 'total',
      header: 'Total',
      cell: (r) => `${r.currencyName} ${this.numberPipe.transform(r.total ?? 0, '1.2-2')}`,
      isSortable: true,
    },
    { columnDef: 'statusLabel', header: 'Status', cell: (r) => r.statusLabel, isSortable: true },
    { columnDef: 'sent', header: 'Sent', cell: (r) => r.sent, isSortable: false },
  ];

  dropdownFilters: DropdownFilter<Row>[] = [
    {
      columnDef: 'statusLabel',
      placeholder: 'Status',
      options: Object.values(GROUP_INVOICE_STATUS_LABELS),
      multiple: true,
      searchable: false,
    },
  ];

  editRoute = (r: Row) => ['/accounting/group-invoices', r.id];
}
