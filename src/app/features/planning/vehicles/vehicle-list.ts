import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable } from 'rxjs';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { NotificationService } from '../../../core/services/notification.service';
import { Vehicle } from '../models/planning.model';
import { VehicleService } from '../services/planning.services';

@Component({
  selector: 'app-vehicle-list',
  standalone: true,
  imports: [CommonModule, RouterModule, ListPageComponent, DataTableComponent],
  template: `
    <app-list-page>
      <app-data-table featureName="vehicles" [dataInput]="vehicles$" [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns" [enableFilter]="true" [enableSort]="true"
        [enablePaginator]="true" filterPlaceholder="Search vehicles..." [editRoute]="editRoute"
        [enableDelete]="true" (deleteAction)="onDelete($event)" title="Vehicles" newRoute="/vehicles/new"
        newButtonText="Add Vehicle">
      </app-data-table>
    </app-list-page>
  `,
})
export class VehicleListComponent {
  private service = inject(VehicleService);
  private notificationService = inject(NotificationService);

  vehicles$: Observable<Vehicle[]> = this.service.getAll();
  displayedColumns = ['name', 'plateNumber', 'vehicleCategoryName', 'capacity', 'isActive', 'actions'];

  columnDefs: ColumnDefinition<Vehicle>[] = [
    { columnDef: 'name', header: 'Name', cell: (v) => v.name, isSortable: true },
    { columnDef: 'plateNumber', header: 'Plate', cell: (v) => v.plateNumber ?? '', isSortable: true },
    { columnDef: 'vehicleCategoryName', header: 'Category', cell: (v) => v.vehicleCategoryName ?? '', isSortable: true },
    { columnDef: 'capacity', header: 'Seats', cell: (v) => v.capacity, isSortable: true },
    { columnDef: 'isActive', header: 'Active', cell: (v) => (v.isActive === false ? 'No' : 'Yes'), isSortable: true },
  ];

  editRoute = (v: Vehicle) => ['/vehicles', 'edit', v.id];

  async onDelete(v: Vehicle) {
    if (!confirm(`Delete vehicle "${v.name}"? Trips keep its name. Consider marking it inactive instead.`)) return;
    try {
      await this.service.delete(v.id);
      this.notificationService.showSuccess('Vehicle deleted.');
    } catch {
      this.notificationService.showError('Failed to delete the vehicle.');
    }
  }
}
