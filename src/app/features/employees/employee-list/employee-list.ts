import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable } from 'rxjs';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { NotificationService } from '../../../core/services/notification.service';
import { Employee, addressLabel, defaultAddress } from '../models/employee.model';
import { EmployeeService } from '../services/employee.service';

@Component({
  selector: 'app-employee-list',
  standalone: true,
  imports: [CommonModule, RouterModule, ListPageComponent, DataTableComponent],
  template: `
    <app-list-page>
      <app-data-table featureName="employees" [dataInput]="employees$" [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns" [enableFilter]="true" [enableSort]="true"
        [enablePaginator]="true" filterPlaceholder="Search employees..." [editRoute]="editRoute"
        [enableDelete]="true" (deleteAction)="onDelete($event)" title="Employees" newRoute="/employees/new"
        newButtonText="Add Employee">
      </app-data-table>
    </app-list-page>
  `,
})
export class EmployeeListComponent {
  private service = inject(EmployeeService);
  private notificationService = inject(NotificationService);

  employees$: Observable<Employee[]> = this.service.getAll();
  displayedColumns = ['name', 'jobTitle', 'phone', 'address', 'account', 'isActive', 'actions'];

  columnDefs: ColumnDefinition<Employee>[] = [
    { columnDef: 'name', header: 'Name', cell: (e) => e.name, isSortable: true },
    { columnDef: 'jobTitle', header: 'Job title', cell: (e) => e.jobTitle ?? '', isSortable: true },
    { columnDef: 'phone', header: 'Phone', cell: (e) => e.phone ?? '', isSortable: true },
    {
      columnDef: 'address',
      header: 'Default address',
      cell: (e) => {
        const a = defaultAddress(e);
        return a ? addressLabel(a) : '';
      },
      isSortable: false,
    },
    { columnDef: 'account', header: 'TIZAN account', cell: (e) => (e.userId ? 'Yes' : 'No'), isSortable: true },
    { columnDef: 'isActive', header: 'Active', cell: (e) => (e.isActive === false ? 'No' : 'Yes'), isSortable: true },
  ];

  editRoute = (e: Employee) => ['/employees', 'edit', e.id];

  async onDelete(e: Employee) {
    if (!confirm(`Delete employee "${e.name}"? Staff transfers keep the name. Consider marking them inactive instead.`)) return;
    try {
      await this.service.delete(e.id);
      this.notificationService.showSuccess('Employee deleted.');
    } catch {
      this.notificationService.showError('Failed to delete the employee.');
    }
  }
}
