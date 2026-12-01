import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable } from 'rxjs';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { DataTableComponent } from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { NotificationService } from '../../../core/services/notification.service';
import { Guide } from '../models/planning.model';
import { GuideService } from '../services/planning.services';

@Component({
  selector: 'app-guide-list',
  standalone: true,
  imports: [CommonModule, RouterModule, ListPageComponent, DataTableComponent],
  template: `
    <app-list-page>
      <app-data-table featureName="guides" [dataInput]="guides$" [columnDefinitions]="columnDefs"
        [displayedColumnsInput]="displayedColumns" [enableFilter]="true" [enableSort]="true"
        [enablePaginator]="true" filterPlaceholder="Search guides..." [editRoute]="editRoute"
        [enableDelete]="true" (deleteAction)="onDelete($event)" title="Guides" newRoute="/guides/new"
        newButtonText="Add Guide">
      </app-data-table>
    </app-list-page>
  `,
})
export class GuideListComponent {
  private service = inject(GuideService);
  private notificationService = inject(NotificationService);

  guides$: Observable<Guide[]> = this.service.getAll();
  displayedColumns = ['name', 'phone', 'languages', 'isActive', 'actions'];

  columnDefs: ColumnDefinition<Guide>[] = [
    { columnDef: 'name', header: 'Name', cell: (g) => g.name, isSortable: true },
    { columnDef: 'phone', header: 'Phone', cell: (g) => g.phone ?? '', isSortable: true },
    { columnDef: 'languages', header: 'Languages', cell: (g) => (g.languages ?? []).join(', '), isSortable: false },
    { columnDef: 'isActive', header: 'Active', cell: (g) => (g.isActive === false ? 'No' : 'Yes'), isSortable: true },
  ];

  editRoute = (g: Guide) => ['/guides', 'edit', g.id];

  async onDelete(g: Guide) {
    if (!confirm(`Delete guide "${g.name}"? Trips keep the name. Consider marking them inactive instead.`)) return;
    try {
      await this.service.delete(g.id);
      this.notificationService.showSuccess('Guide deleted.');
    } catch {
      this.notificationService.showError('Failed to delete the guide.');
    }
  }
}
