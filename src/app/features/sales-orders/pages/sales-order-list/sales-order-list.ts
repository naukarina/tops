import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable, ReplaySubject, of } from 'rxjs';
import { catchError, debounceTime, map, switchMap, tap } from 'rxjs/operators';
import { SalesOrder, SalesOrderStatus, SalesOrderCategory } from '../../models/sales-order.model';
import { SalesOrderService } from '../../services/sales-order.service';
import { SalesOrderSearch } from '../../utils/sales-order-search.util';
import { SalesOrderSearchComponent } from './sales-order-search/sales-order-search';
import { NotificationService } from '../../../../core/services/notification.service';

// Shared Components
import { ListPageComponent } from '../../../../shared/components/list-page/list-page';
import {
  DataTableComponent,
  DropdownFilter,
} from '../../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../../shared/components/data-table/column-definition.model';

// Material Imports
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';

@Component({
  selector: 'app-sales-order-list',
  standalone: true,
  imports: [CommonModule, RouterModule, ListPageComponent, DataTableComponent, MatIconModule, MatProgressBarModule, SalesOrderSearchComponent],
  templateUrl: './sales-order-list.html',
  styleUrls: ['./sales-order-list.scss'],
  providers: [DatePipe],
})
export class SalesOrderListComponent {
  private salesOrderService = inject(SalesOrderService);
  private cdr = inject(ChangeDetectorRef);
  private notificationService = inject(NotificationService);
  private datePipe = inject(DatePipe);

  // Replayed: the search bar sends its first search before the table subscribes.
  readonly search$ = new ReplaySubject<SalesOrderSearch>(1);

  loading = true;
  capped = false;

  /** The orders found by the search bar; only those are read from the database. */
  salesOrders$: Observable<SalesOrder[]> = this.search$.pipe(
    debounceTime(300), // typing
    tap(() => this.setState(true)),
    switchMap((search) =>
      this.salesOrderService.search(search).pipe(
        catchError((error) => {
          console.error('Error searching sales orders:', error);
          this.notificationService.showError('The sales orders could not be loaded.');
          return of({ orders: [], capped: false });
        }),
      ),
    ),
    tap(({ capped }) => this.setState(false, capped)),
    map(({ orders }) => orders),
  );

  // Firestore answers can arrive outside Angular's zone, hence markForCheck.
  private setState(loading: boolean, capped = false): void {
    this.loading = loading;
    this.capped = capped;
    this.cdr.markForCheck();
  }

  // Define which columns to show in the table
  displayedColumns = [
    'orderNumber',
    'status',
    'category',
    'partnerName',
    'guestName',
    'guestArrivalDate',
    'guestDepartureDate',
    'totalPrice',
    'actions',
  ];

  // Define all columns for filtering and potential export
  columnsForTable = [
    'orderNumber',
    'status',
    'category',
    'partnerName',
    'guestName',
    'guestArrivalDate',
    'guestDepartureDate',
    'totalPrice',
    'tourOperatorName',
    'fileRef',
    'createdAt',
  ];

  // Column definitions for the data-table
  columnDefs: ColumnDefinition<SalesOrder>[] = [
    {
      columnDef: 'orderNumber',
      header: 'Order #',
      // --- MODIFIED: Changed padStart(8, '0') to padStart(7, '0') ---
      cell: (so) =>
        so.orderNumber <= 0 ? 'Generating...' : String(so.orderNumber).padStart(7, '0'),
      // --- END MOD ---
      isSortable: true,
    },
    {
      columnDef: 'status',
      header: 'Status',
      cell: (so) =>
        so.cancellation && so.status !== SalesOrderStatus.CANCELLED
          ? `${so.status} (cancellation pending)`
          : so.status,
      isSortable: true,
    },
    {
      columnDef: 'category',
      header: 'Category',
      cell: (so) => so.category,
      isSortable: true,
    },
    {
      columnDef: 'partnerName',
      header: 'Partner',
      cell: (so) => so.partnerName,
      isSortable: true,
    },
    {
      columnDef: 'guestName',
      header: 'Guest',
      cell: (so) => so.guestName || '',
      isSortable: true,
    },
    {
      columnDef: 'guestArrivalDate',
      header: 'Arrival',
      cell: (so) =>
        so.guestArrivalDate ? this.datePipe.transform(so.guestArrivalDate.toDate()) : '',
      isSortable: true,
    },
    {
      columnDef: 'guestDepartureDate',
      header: 'Departure',
      cell: (so) =>
        so.guestDepartureDate ? this.datePipe.transform(so.guestDepartureDate.toDate()) : '',
      isSortable: true,
    },
    {
      columnDef: 'totalPrice',
      header: 'Total',
      cell: (so) => so.totalPrice, // You can add currency pipe here
      isSortable: true,
    },
    {
      columnDef: 'tourOperatorName',
      header: 'Tour Operator',
      cell: (so) => so.tourOperatorName || '',
      isSortable: true,
    },
    {
      columnDef: 'fileRef',
      header: 'File Ref',
      cell: (so) => so.fileRef || '',
      isSortable: true,
    },
    {
      columnDef: 'createdAt',
      header: 'Created',
      cell: (so) =>
        [this.datePipe.transform((so.createdAt as any)?.toDate?.(), 'dd/MM/yyyy HH:mm'), so.createdByName]
          .filter(Boolean)
          .join(' - '),
      isSortable: true,
    },
  ];

  // Dropdown filters
  salesOrderDropdownFilters: DropdownFilter<SalesOrder>[] = [
    {
      columnDef: 'status',
      placeholder: 'Filter by Status',
      options: Object.values(SalesOrderStatus),
      multiple: true,
      searchable: false,
    },
    {
      columnDef: 'category',
      placeholder: 'Filter by Category',
      options: Object.values(SalesOrderCategory),
      multiple: true,
      searchable: false,
    },
  ];

  salesOrderEditRoute = (so: SalesOrder) => ['/sales-orders', 'edit', so.id];

  /** Cancelled orders, and orders whose cancellation is already under way, cannot be cancelled again. */
  canCancel = (so: SalesOrder) => so.status !== SalesOrderStatus.CANCELLED && !so.cancellation;

  /** Cancels the order and its reservations (never deletes them). */
  async onCancelSalesOrder(so: SalesOrder) {
    const label = so.orderNumber > 0 ? `#${String(so.orderNumber).padStart(7, '0')}` : '(new)';
    if (
      !confirm(
        `Cancel Sales Order ${label} and all its reservations?\n\n` +
          'Late cancellations need the planner’s confirmation first.',
      )
    ) {
      return;
    }
    try {
      const result = await this.salesOrderService.cancelSalesOrder(so);
      if (result.orderCancelled) {
        this.notificationService.showSuccess(`Sales Order ${label} cancelled.`);
      } else {
        this.notificationService.showSuccess(
          `Cancellation requested: ${result.cancelled} reservation(s) cancelled, ` +
            `${result.pending} waiting for confirmation. The order is cancelled once they are accepted.`,
        );
      }
    } catch (error: any) {
      console.error('Error cancelling sales order:', error);
      this.notificationService.showError(error?.message || 'Failed to cancel the sales order.');
    }
  }
}
