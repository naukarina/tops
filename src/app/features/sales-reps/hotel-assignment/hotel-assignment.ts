import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { NotificationService } from '../../../core/services/notification.service';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { SalesRepDirectoryService } from '../services/sales-rep.services';

/** Which sales rep looks after the guests of each hotel. */
@Component({
  selector: 'app-hotel-assignment',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, ListPageComponent],
  template: `
    <app-list-page>
      <div class="head">
        <div>
          <h2>Hotels per sales rep</h2>
          <p class="hint">The sales rep who looks after the guests staying at each hotel.</p>
        </div>
        <a mat-stroked-button routerLink="/sales-reps"><mat-icon>arrow_back</mat-icon> Sales reps</a>
      </div>
      @if (vm$ | async; as vm) {
        <div class="tools">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Search hotels</mat-label>
            <input matInput [(ngModel)]="search" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Show</mat-label>
            <mat-select [(ngModel)]="show">
              <mat-option value="all">All hotels</mat-option>
              <mat-option value="none">Without a sales rep</mat-option>
            </mat-select>
          </mat-form-field>
        </div>
        <table>
          <tr><th>Hotel</th><th>Region</th><th>Sales rep</th></tr>
          @for (h of visible(vm.hotels); track h.id) {
            <tr>
              <td>{{ h.name }}</td>
              <td>{{ h.hotelInfo?.region || '' }}</td>
              <td>
                <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rep">
                  <mat-select [value]="h.salesRepUserId ?? null" (selectionChange)="assign(h, $event.value, vm.reps)">
                    <mat-option [value]="null">None</mat-option>
                    @for (r of vm.reps; track r.id) {
                      <mat-option [value]="r.id">{{ r.displayName }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              </td>
            </tr>
          }
        </table>
      }
    </app-list-page>
  `,
  styles: [
    `.head { display: flex; justify-content: space-between; align-items: flex-end; padding: 1.5rem 1.5rem 0.5rem; }
     .head h2 { margin: 0 0 4px; font-size: 22px; font-weight: 500; }
     .hint { margin: 0; color: #5f6368; }
     .tools { display: flex; gap: 12px; padding: 0.5rem 1.5rem; }
     table { width: calc(100% - 3rem); margin: 0 1.5rem 1.5rem; border-collapse: collapse; font-size: 13px; }
     th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #eee; }
     th { color: #5f6368; font-weight: 500; }
     .rep { width: 240px; }`,
  ],
})
export class HotelAssignmentComponent {
  private partnerService = inject(PartnerService);
  private notificationService = inject(NotificationService);

  search = '';
  show: 'all' | 'none' = 'all';

  vm$ = combineLatest([this.partnerService.getAll(), inject(SalesRepDirectoryService).salesReps$]).pipe(
    map(([partners, reps]) => ({
      hotels: partners.filter((p) => p.type === PartnerType.HOTEL).sort((a, b) => a.name.localeCompare(b.name)),
      reps,
    })),
  );

  visible(hotels: Partner[]): Partner[] {
    const q = this.search.trim().toLowerCase();
    return hotels.filter(
      (h) => (!q || h.name.toLowerCase().includes(q)) && (this.show === 'all' || !h.salesRepUserId),
    );
  }

  async assign(hotel: Partner, repId: string | null, reps: { id: string; displayName: string }[]): Promise<void> {
    const rep = reps.find((r) => r.id === repId) ?? null;
    try {
      await this.partnerService.update(hotel.id, { salesRepUserId: rep?.id ?? null, salesRepName: rep?.displayName ?? null });
      this.notificationService.showSuccess(`${hotel.name}: ${rep ? rep.displayName : 'no sales rep'}.`);
    } catch {
      this.notificationService.showError('Saving failed.');
    }
  }
}
