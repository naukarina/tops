import { Component, inject } from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable, map } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent, DropdownFilter } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { NotificationService } from '../../../core/services/notification.service';
import {
  PURCHASE_ORDER_STATUS_LABELS,
  PurchaseOrder,
  PurchaseOrderStatus,
} from '../models/purchase-order.model';
import { PurchaseOrderService } from '../services/purchase-order.service';

/** List row: the purchase order plus a few display fields the table can filter on. */
type Row = PurchaseOrder & { statusLabel: string; period: string };

@Component({
  selector: 'app-purchase-order-list',
  standalone: true,
  imports: [CommonModule, RouterModule, MatButtonModule, MatIconModule, ListPageComponent, DataTableComponent],
  providers: [DatePipe, DecimalPipe],
  template: `
    <app-list-page>
      <div class="po-toolbar">
        <a mat-stroked-button color="primary" routerLink="/purchase-orders/generate">
          <mat-icon>auto_awesome</mat-icon> Generate from reservations
        </a>
      </div>
      <app-data-table featureName="purchase-orders" [dataInput]="rows$" [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns" [enableFilter]="true" [enableSort]="true"
        [enablePaginator]="true" [pageSizeOptions]="[20, 50, 100]" filterPlaceholder="Search supplier, number..."
        [dropdownFilters]="dropdownFilters" [editRoute]="editRoute" [enableDelete]="true"
        [canDelete]="canDelete" (deleteAction)="onDelete($event)" title="Purchase orders"
        newRoute="/purchase-orders/new" newButtonText="New purchase order">
      </app-data-table>
    </app-list-page>
  `,
  styles: [`.po-toolbar { display: flex; justify-content: flex-end; margin-bottom: 8px; }`],
})
export class PurchaseOrderListComponent {
  private service = inject(PurchaseOrderService);
  private notificationService = inject(NotificationService);
  private datePipe = inject(DatePipe);
  private numberPipe = inject(DecimalPipe);

  rows$: Observable<Row[]> = this.service.getAll().pipe(
    map((pos) =>
      pos
        .map((po) => ({ ...po, statusLabel: PURCHASE_ORDER_STATUS_LABELS[po.status] ?? po.status, period: this.period(po) }))
        // Newest first: drafts without a number yet on top.
        .sort((a, b) => (b.poNumber > 0 ? b.poNumber : Infinity) - (a.poNumber > 0 ? a.poNumber : Infinity)),
    ),
  );

  displayedColumns = ['poNumber', 'supplierName', 'period', 'lines', 'total', 'statusLabel', 'invoice', 'actions'];

  columnDefs: ColumnDefinition<Row>[] = [
    { columnDef: 'poNumber', header: 'PO #', cell: (p) => (p.poNumber > 0 ? p.poNumber : '…'), isSortable: true },
    { columnDef: 'supplierName', header: 'Supplier', cell: (p) => p.supplierName, isSortable: true },
    { columnDef: 'period', header: 'Service dates', cell: (p) => p.period, isSortable: false },
    { columnDef: 'lines', header: 'Lines', cell: (p) => p.lines?.length ?? 0, isSortable: false },
    {
      columnDef: 'total',
      header: 'Total',
      cell: (p) => `${p.currencyName} ${this.numberPipe.transform(p.total ?? 0, '1.2-2')}`,
      isSortable: true,
    },
    { columnDef: 'statusLabel', header: 'Status', cell: (p) => p.statusLabel, isSortable: true },
    {
      columnDef: 'invoice',
      header: 'Supplier invoice',
      cell: (p) => p.supplierInvoice?.number ?? '',
      isSortable: false,
    },
  ];

  dropdownFilters: DropdownFilter<Row>[] = [
    {
      columnDef: 'statusLabel',
      placeholder: 'Status',
      options: Object.values(PURCHASE_ORDER_STATUS_LABELS),
      multiple: true,
      searchable: false,
    },
  ];

  editRoute = (p: Row) => ['/purchase-orders', 'edit', p.id];
  canDelete = (p: Row) => p.status === PurchaseOrderStatus.DRAFT;

  async onDelete(p: Row) {
    if (p.status !== PurchaseOrderStatus.DRAFT) {
      this.notificationService.showError('Only drafts can be deleted. Cancel an issued purchase order instead.');
      return;
    }
    if (!confirm(`Delete the draft purchase order for ${p.supplierName}? Its reservations can be ordered again.`)) return;
    try {
      await this.service.delete(p.id);
      this.notificationService.showSuccess('Draft deleted.');
    } catch {
      /* the service shows the error */
    }
  }

  private period(po: PurchaseOrder): string {
    if (!po.dateFrom) return '';
    const from = this.datePipe.transform(po.dateFrom.toDate(), 'dd MMM');
    const to = this.datePipe.transform(po.dateTo?.toDate() ?? po.dateFrom.toDate(), 'dd MMM yyyy');
    return from === to?.slice(0, 6) ? to! : `${from} – ${to}`;
  }
}
