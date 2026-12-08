import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom } from 'rxjs';

import { NotificationService } from '../../../core/services/notification.service';
import { PermissionService } from '../../../core/auth/permission.service';
import { Employee } from '../../employees/models/employee.model';
import { EmployeeService } from '../../employees/services/employee.service';
import {
  RESERVATION_STATUS_LABELS,
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationStatus,
} from '../../reservations/models/reservation.model';
import { StaffTransferService } from '../services/staff-transfer.service';
import { StaffTransferDialogComponent, StaffTransferDialogData } from '../staff-transfer-dialog/staff-transfer-dialog';

@Component({
  selector: 'app-staff-transfer-list',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCardModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
  ],
  template: `
    <div class="container-fluid st-page">
      <div class="st-head">
        <h2>Staff transfers</h2>
        <span class="spacer"></span>
        @if (canEdit) {
          <button mat-flat-button color="primary" (click)="open()">
            <mat-icon>add</mat-icon> New staff transfer
          </button>
        }
      </div>
      <p class="hint">
        Transfers for employees: planned and paid to the supplier like any other transfer, never invoiced.
      </p>

      <div class="filters">
        <mat-form-field appearance="outline">
          <mat-label>From</mat-label>
          <input matInput [matDatepicker]="fromPicker" [(ngModel)]="from" (dateChange)="load()" />
          <mat-datepicker-toggle matIconSuffix [for]="fromPicker"></mat-datepicker-toggle>
          <mat-datepicker #fromPicker></mat-datepicker>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>To</mat-label>
          <input matInput [matDatepicker]="toPicker" [(ngModel)]="to" (dateChange)="load()" />
          <mat-datepicker-toggle matIconSuffix [for]="toPicker"></mat-datepicker-toggle>
          <mat-datepicker #toPicker></mat-datepicker>
        </mat-form-field>
        <mat-form-field appearance="outline" class="search">
          <mat-label>Search</mat-label>
          <input matInput [(ngModel)]="search" placeholder="Name, place, flight…" />
        </mat-form-field>
      </div>

      <mat-card>
        <mat-card-content>
          @if (loading) {
            <p class="empty">Loading…</p>
          } @else if (visible.length === 0) {
            <p class="empty">No staff transfers in this period.</p>
          } @else {
            <div class="table-scroll">
              <table class="st-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Pickup</th>
                    <th>Type</th>
                    <th>Employees</th>
                    <th>From → To</th>
                    <th>Flight</th>
                    <th>Product</th>
                    <th>Planned</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of visible; track r.id) {
                    <tr [class.cancelled]="r.status === 'CANCELLED'">
                      <td>{{ r.date?.toDate() | date: 'EEE dd MMM' }}</td>
                      <td>{{ r.pickupTime || '' }}</td>
                      <td>{{ typeLabel(r) }}</td>
                      <td>{{ r.guestName }} <span class="muted">({{ r.pax?.total ?? 0 }})</span></td>
                      <td>{{ place(r.fromLocation) }} → {{ place(r.toLocation) }}</td>
                      <td>{{ r.flightNumber || '' }} {{ r.flightTime || '' }}</td>
                      <td>{{ r.productName }}</td>
                      <td>{{ planned(r) }}</td>
                      <td>
                        {{ statusLabel(r) }}
                        @if (r.pendingChange?.status === 'PENDING') {
                          <span class="pending" matTooltip="Waiting for the supplier's confirmation">· change pending</span>
                        }
                      </td>
                      <td class="actions">
                        @if (canEdit && r.status !== 'CANCELLED') {
                          <button mat-icon-button (click)="open(r)" aria-label="Edit" matTooltip="Edit">
                            <mat-icon>edit</mat-icon>
                          </button>
                          <button mat-icon-button (click)="cancel(r)" aria-label="Cancel" matTooltip="Cancel transfer">
                            <mat-icon>cancel</mat-icon>
                          </button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </mat-card-content>
      </mat-card>
    </div>
  `,
  styles: [
    `
      .st-page { padding: 2rem; }
      .st-head { display: flex; align-items: center; gap: 12px; }
      .st-head h2 { margin: 0; font-size: 20px; font-weight: 600; }
      .spacer { flex: 1; }
      .hint { color: #6c757d; font-size: 13px; margin: 4px 0 16px; }
      .filters { display: flex; flex-wrap: wrap; gap: 0 12px; }
      .filters .search { flex: 1 1 220px; }
      .empty { color: #6c757d; margin: 0; padding: 8px 0; }
      .table-scroll { overflow-x: auto; }
      .st-table { width: 100%; border-collapse: collapse; font-size: 13px; }
      .st-table th, .st-table td { text-align: left; padding: 8px; border-bottom: 1px solid #eeede8; white-space: nowrap; }
      .st-table th { color: #6c757d; font-weight: 600; }
      .st-table td:nth-child(4), .st-table td:nth-child(5) { white-space: normal; }
      .st-table tr.cancelled td { color: #9a9993; text-decoration: line-through; }
      .st-table tr.cancelled td.actions { text-decoration: none; }
      .muted { color: #898781; }
      .pending { color: #b26a00; }
      .actions { text-align: right; }
    `,
  ],
})
export class StaffTransferListComponent implements OnInit, OnDestroy {
  private service = inject(StaffTransferService);
  private employeeService = inject(EmployeeService);
  private dialog = inject(MatDialog);
  private notification = inject(NotificationService);
  private permissions = inject(PermissionService);

  from = startOfDay(new Date());
  to = addDays(startOfDay(new Date()), 13);
  search = '';
  loading = true;
  canEdit = false;

  private transfers: Reservation[] = [];
  private employees: Employee[] = [];
  private sub?: Subscription;
  private subs = new Subscription();

  ngOnInit(): void {
    this.subs.add(this.permissions.hasAccess('staff-transfers', 'user').subscribe((ok) => (this.canEdit = ok)));
    this.subs.add(this.employeeService.getAll().subscribe((list) => (this.employees = list ?? [])));
    this.load();
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.subs.unsubscribe();
  }

  load(): void {
    if (!this.from || !this.to) return;
    this.loading = true;
    this.sub?.unsubscribe();
    this.sub = this.service.getByDateRange(this.from, this.to).subscribe((list) => {
      this.transfers = [...list].sort((a, b) => this.sortKey(a).localeCompare(this.sortKey(b)));
      this.loading = false;
    });
  }

  get visible(): Reservation[] {
    const q = this.search.trim().toLowerCase();
    if (!q) return this.transfers;
    return this.transfers.filter((r) =>
      [r.guestName, r.fromLocation, r.toLocation, r.flightNumber, r.productName, r.remarks]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }

  private sortKey(r: Reservation): string {
    const d = r.date?.toDate();
    const day = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
    return `${day} ${r.pickupTime || r.flightTime || '99:99'}`;
  }

  typeLabel(r: Reservation): string {
    return RESERVATION_TYPE_LABELS[r.type] ?? r.type;
  }

  statusLabel(r: Reservation): string {
    return RESERVATION_STATUS_LABELS[r.status as ReservationStatus] ?? r.status;
  }

  place(p: string | null): string {
    return p === 'AIRPORT' ? 'Airport' : (p ?? '—');
  }

  planned(r: Reservation): string {
    const f = r.fulfillment;
    if (!f) return '';
    const who = [f.driverName, f.vehicleName].filter(Boolean).join(' · ');
    if (who) return who;
    if (f.tripId) return 'In a trip';
    if (f.supplierName) return f.supplierName;
    return f.mode === 'UNASSIGNED' ? 'Not planned' : '';
  }

  async open(existing?: Reservation): Promise<void> {
    // Active employees, plus inactive ones already on this transfer.
    const onTransfer = new Set(existing?.employeeIds ?? []);
    const employees = this.employees
      .filter((e) => e.isActive !== false || onTransfer.has(e.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    const data: StaffTransferDialogData = {
      employees,
      defaultDate: existing ? null : this.from,
      reservation: existing ?? null,
    };
    const result = await firstValueFrom(
      this.dialog.open(StaffTransferDialogComponent, { width: '640px', maxHeight: '90vh', data }).afterClosed(),
    );
    if (!result) return;
    try {
      const original = existing ?? null;
      const edited = existing ? { ...result, status: existing.status, pendingChange: existing.pendingChange } : result;
      const outcome = await this.service.save(original, edited);
      this.notification.showSuccess(
        outcome === 'PENDING' ? 'Saved: waiting for the supplier to confirm.' : outcome === 'UNCHANGED' ? 'No changes.' : 'Staff transfer saved.',
      );
    } catch (e: any) {
      this.notification.showError(e?.message || 'Failed to save the staff transfer.');
    }
  }

  async cancel(r: Reservation): Promise<void> {
    if (!confirm(`Cancel the staff transfer of ${r.guestName}?`)) return;
    try {
      const outcome = await this.service.cancel(r);
      this.notification.showSuccess(outcome === 'PENDING' ? 'Cancellation sent for confirmation.' : 'Staff transfer cancelled.');
    } catch (e: any) {
      this.notification.showError(e?.message || 'Failed to cancel the staff transfer.');
    }
  }
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}
