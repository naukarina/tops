import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable } from 'rxjs';
import { NotificationService } from '../../../core/services/notification.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { RESERVATION_TYPE_LABELS } from '../../reservations/models/reservation.model';
import { ADD_ON_QTY_RULE_LABELS, AddOn } from '../models/add-on.model';
import { AddOnService } from '../services/add-on.service';

@Component({
  selector: 'app-add-on-list',
  standalone: true,
  imports: [CommonModule, RouterModule, ListPageComponent, DataTableComponent],
  template: `
    <app-list-page>
      <app-data-table
        featureName="add-ons"
        [dataInput]="addOns$"
        [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns"
        [enableFilter]="true"
        [enableSort]="true"
        [enablePaginator]="true"
        filterPlaceholder="Search add-ons..."
        [editRoute]="editRoute"
        [enableDelete]="true"
        (deleteAction)="onDelete($event)"
        title="Add-ons"
        newRoute="/add-ons/new"
        newButtonText="Add Add-on"
      >
      </app-data-table>
    </app-list-page>
  `,
})
export class AddOnListComponent {
  private addOnService = inject(AddOnService);
  private notificationService = inject(NotificationService);
  private baseCurrency = inject(CompanySettingsService).baseCurrency;

  addOns$: Observable<AddOn[]> = this.addOnService.getSorted();

  displayedColumns = [
    'order',
    'name',
    'code',
    'partnerName',
    'unitCost',
    'sellingPrice',
    'qtyRule',
    'reservationTypes',
    'defaultOn',
    'active',
    'actions',
  ];

  columnDefs: ColumnDefinition<AddOn>[] = [
    { columnDef: 'order', header: '#', cell: (a) => String(a.order ?? ''), isSortable: true },
    { columnDef: 'name', header: 'Name', cell: (a) => a.name, isSortable: true },
    { columnDef: 'code', header: 'Code', cell: (a) => a.code, isSortable: true },
    {
      columnDef: 'partnerName',
      header: 'Supplier',
      cell: (a) => a.partnerName || 'Supplier of the service',
      isSortable: true,
    },
    {
      columnDef: 'unitCost',
      header: 'Unit cost',
      cell: (a) => `${this.baseCurrency} ${(a.unitCost ?? 0).toFixed(2)}`,
      isSortable: true,
    },
    {
      columnDef: 'sellingPrice',
      header: 'Selling price',
      cell: (a) =>
        a.billingProductName
          ? `Pricelist: ${a.billingProductName}`
          : `${this.baseCurrency} ${(a.sellingPrice ?? 0).toFixed(2)}${a.chargeByDefault ? ' (charged)' : ''}`,
    },
    {
      columnDef: 'qtyRule',
      header: 'Quantity',
      cell: (a) => ADD_ON_QTY_RULE_LABELS[a.qtyRule] ?? a.qtyRule,
      isSortable: true,
    },
    {
      columnDef: 'reservationTypes',
      header: 'Offered on',
      cell: (a) => (a.reservationTypes ?? []).map((t) => RESERVATION_TYPE_LABELS[t] ?? t).join(', '),
    },
    { columnDef: 'defaultOn', header: 'Default on', cell: (a) => (a.defaultOn ? 'Yes' : 'No') },
    { columnDef: 'active', header: 'Active', cell: (a) => (a.active ? 'Yes' : 'No'), isSortable: true },
  ];

  editRoute = (a: AddOn) => ['/add-ons', 'edit', a.id];

  async onDelete(addOn: AddOn) {
    const ok = confirm(
      `Delete "${addOn.name}"?\n\nReservations that already have it keep it. ` +
        'To stop offering it, you can also make it inactive instead.',
    );
    if (!ok) return;
    try {
      await this.addOnService.delete(addOn.id);
      this.notificationService.showSuccess('Add-on deleted.');
    } catch {
      this.notificationService.showError('Failed to delete the add-on.');
    }
  }
}
