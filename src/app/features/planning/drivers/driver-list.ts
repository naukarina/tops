import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable } from 'rxjs';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { NotificationService } from '../../../core/services/notification.service';
import { Driver } from '../models/planning.model';
import { DriverService } from '../services/planning.services';

@Component({
  selector: 'app-driver-list',
  standalone: true,
  imports: [CommonModule, RouterModule, ListPageComponent, DataTableComponent],
  template: `
    <app-list-page>
      <app-data-table featureName="drivers" [dataInput]="drivers$" [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns" [enableFilter]="true" [enableSort]="true"
        [enablePaginator]="true" filterPlaceholder="Search drivers..." [editRoute]="editRoute"
        [enableDelete]="true" (deleteAction)="onDelete($event)" title="Drivers" newRoute="/drivers/new"
        newButtonText="Add Driver">
      </app-data-table>
    </app-list-page>
  `,
})
export class DriverListComponent {
  private service = inject(DriverService);
  private notificationService = inject(NotificationService);

  drivers$: Observable<Driver[]> = this.service.getAll();
  displayedColumns = ['name', 'phone', 'licenseNumber', 'isActive', 'actions'];

  columnDefs: ColumnDefinition<Driver>[] = [
    { columnDef: 'name', header: 'Name', cell: (d) => d.name, isSortable: true },
    { columnDef: 'phone', header: 'Phone', cell: (d) => d.phone ?? '', isSortable: true },
    { columnDef: 'licenseNumber', header: 'Licence', cell: (d) => d.licenseNumber ?? '', isSortable: true },
    { columnDef: 'isActive', header: 'Active', cell: (d) => (d.isActive === false ? 'No' : 'Yes'), isSortable: true },
  ];

  editRoute = (d: Driver) => ['/drivers', 'edit', d.id];

  async onDelete(d: Driver) {
    if (!confirm(`Delete driver "${d.name}"? Trips keep the name. Consider marking them inactive instead.`)) return;
    try {
      await this.service.delete(d.id);
      this.notificationService.showSuccess('Driver deleted.');
    } catch {
      this.notificationService.showError('Failed to delete the driver.');
    }
  }
}
