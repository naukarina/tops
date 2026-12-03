import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BehaviorSubject, combineLatest, firstValueFrom, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { PermissionService } from '../../../core/auth/permission.service';
import { NotificationService } from '../../../core/services/notification.service';
import { Flight, FlightDirection, FlightDraft, WEEKDAY_LABELS } from '../models/flight.model';
import { FlightService } from '../services/flight.service';
import { FlightDialogComponent, FlightDialogData } from '../flight-dialog/flight-dialog';
import { FlightImportDialogComponent } from '../flight-import-dialog/flight-import-dialog';
import { ParseResult } from '../utils/flight-schedule-parser';

/** Feature key: 'readonly' to view, 'user' to import and edit. */
export const FLIGHTS_FEATURE = 'flights';

const PAGE = 200;

@Component({
  selector: 'app-flight-list',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    ListPageComponent,
  ],
  template: `
    <app-list-page>
      <div class="head">
        <div>
          <h2>Flights</h2>
          <p class="hint">The airport's flight schedule, used to pick flights on arrivals and departures.</p>
        </div>
        @if (canEdit) {
          <div class="actions">
            <button mat-stroked-button type="button" (click)="add()"><mat-icon>add</mat-icon> Add flight</button>
            <button mat-flat-button color="primary" type="button" [disabled]="busy" (click)="importFile()">
              <mat-icon>upload_file</mat-icon> Import schedule
            </button>
          </div>
        }
      </div>

      <div class="filters">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Season</mat-label>
          <mat-select [value]="season$.value" (selectionChange)="season$.next($event.value)">
            @for (s of seasons; track s) { <mat-option [value]="s">{{ s }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-button-toggle-group [value]="direction" (change)="direction = $event.value; refilter()">
          <mat-button-toggle value="ALL">All</mat-button-toggle>
          <mat-button-toggle value="ARRIVAL">Arrivals</mat-button-toggle>
          <mat-button-toggle value="DEPARTURE">Departures</mat-button-toggle>
        </mat-button-toggle-group>
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="small">
          <mat-label>Weekday</mat-label>
          <mat-select [(ngModel)]="weekday" (selectionChange)="refilter()">
            <mat-option [value]="null">All</mat-option>
            @for (d of days; track $index) { <mat-option [value]="$index">{{ d }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Search</mat-label>
          <mat-icon matIconPrefix>search</mat-icon>
          <input matInput [(ngModel)]="search" (ngModelChange)="refilter()" placeholder="Flight, airline, airport…" />
        </mat-form-field>
      </div>

      @if (vm$ | async; as vm) {
        <p class="count">{{ vm.total }} flight(s){{ vm.rows.length < vm.total ? ', showing the first ' + vm.rows.length : '' }}</p>
        <table>
          <tr><th>Day</th><th>Dir.</th><th>Flight</th><th>Airline</th><th>Time</th><th>Route</th><th>Aircraft</th><th>Valid</th><th></th></tr>
          @for (f of vm.rows; track f.id) {
            <tr>
              <td>{{ days[f.weekday] }}</td>
              <td>{{ f.direction === 'ARRIVAL' ? 'ARR' : 'DEP' }}</td>
              <td><strong>{{ f.flightNumber }}</strong></td>
              <td>{{ f.airline }}</td>
              <td>{{ f.time }}</td>
              <td>{{ f.route }}</td>
              <td>{{ f.aircraft || '' }}</td>
              <td class="nowrap">{{ f.validFrom.toDate() | date: 'dd MMM yy' }} – {{ f.validTo.toDate() | date: 'dd MMM yy' }}{{ f.source === 'MANUAL' ? ' · added by hand' : '' }}</td>
              <td class="row-actions">
                @if (canEdit) {
                  <button mat-icon-button type="button" (click)="edit(f)" aria-label="Edit"><mat-icon>edit</mat-icon></button>
                  <button mat-icon-button type="button" color="warn" (click)="remove(f)" aria-label="Delete"><mat-icon>delete</mat-icon></button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="9" class="empty">No flights. Import the airport's schedule to start.</td></tr>
          }
        </table>
      }
    </app-list-page>
  `,
  styles: [
    `.head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; padding: 1.5rem 1.5rem 0.5rem; }
     .head h2 { margin: 0 0 4px; font-size: 22px; font-weight: 500; }
     .hint { margin: 0; color: #5f6368; font-size: 13px; }
     .actions, .filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
     .filters { padding: 0.5rem 1.5rem; }
     .small { width: 130px; }
     .count { margin: 0; padding: 0 1.5rem; color: #5f6368; font-size: 13px; }
     table { width: calc(100% - 3rem); margin: 0.5rem 1.5rem 1.5rem; border-collapse: collapse; font-size: 13px; }
     th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid #eee; }
     th { color: #5f6368; font-weight: 500; }
     .nowrap { white-space: nowrap; }
     .row-actions { text-align: right; white-space: nowrap; }
     .empty { color: #5f6368; }`,
  ],
})
export class FlightListComponent {
  private flightService = inject(FlightService);
  private notificationService = inject(NotificationService);
  private dialog = inject(MatDialog);

  readonly days = WEEKDAY_LABELS;
  seasons: string[] = [];
  season$ = new BehaviorSubject<string | null>(null);
  direction: 'ALL' | FlightDirection = 'ALL';
  weekday: number | null = null;
  search = '';
  private filter$ = new BehaviorSubject<void>(undefined);
  canEdit = false;
  busy = false;

  vm$ = combineLatest([
    this.season$.pipe(switchMap((s) => (s ? this.flightService.getBySeason(s) : of([] as Flight[])))),
    this.filter$,
  ]).pipe(
    map(([flights]) => {
      const q = this.search.trim().toLowerCase();
      const rows = flights
        .filter((f) => this.direction === 'ALL' || f.direction === this.direction)
        .filter((f) => this.weekday === null || f.weekday === this.weekday)
        .filter((f) => !q || [f.flightNumber, f.airline, f.route].join(' ').toLowerCase().includes(q))
        .sort(
          (a, b) =>
            ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) ||
            a.direction.localeCompare(b.direction) ||
            a.time.localeCompare(b.time) ||
            a.validFrom.toMillis() - b.validFrom.toMillis(),
        );
      return { rows: rows.slice(0, PAGE), total: rows.length };
    }),
  );

  constructor() {
    inject(PermissionService)
      .hasAccess(FLIGHTS_FEATURE, 'user')
      .subscribe((ok) => (this.canEdit = ok));
    this.loadSeasons();
  }

  refilter(): void {
    this.filter$.next();
  }

  private async loadSeasons(select?: string): Promise<void> {
    this.seasons = await this.flightService.seasons();
    this.season$.next(select ?? this.season$.value ?? this.seasons[0] ?? null);
  }

  async importFile(): Promise<void> {
    const res: { season: string; result: ParseResult } | undefined = await firstValueFrom(
      this.dialog.open(FlightImportDialogComponent, { maxWidth: '760px', maxHeight: '90vh' }).afterClosed(),
    );
    if (!res) return;
    this.busy = true;
    try {
      const summary = await this.flightService.importSeason(res.season, res.result.flights);
      this.notificationService.showSuccess(
        `${res.season}: ${summary.written} flights imported${summary.removed ? `, ${summary.removed} no longer in the schedule removed` : ''}.`,
      );
      await this.loadSeasons(res.season);
    } catch (e: any) {
      this.notificationService.showError(e?.message || 'The import failed.');
    } finally {
      this.busy = false;
    }
  }

  async add(): Promise<void> {
    await this.openDialog(null);
  }

  async edit(f: Flight): Promise<void> {
    await this.openDialog(f);
  }

  async remove(f: Flight): Promise<void> {
    if (!confirm(`Delete ${f.flightNumber} on ${this.days[f.weekday]} at ${f.time}?`)) return;
    try {
      await this.flightService.deleteFlights([f]);
    } catch {
      this.notificationService.showError('Delete failed.');
    }
  }

  private async openDialog(flight: Flight | null): Promise<void> {
    const data: FlightDialogData = { flight, season: this.season$.value ?? '' };
    const draft: FlightDraft | undefined = await firstValueFrom(this.dialog.open(FlightDialogComponent, { data }).afterClosed());
    if (!draft) return;
    try {
      await this.flightService.saveFlight(flight, draft);
      this.notificationService.showSuccess('Flight saved.');
      if (!this.seasons.includes(draft.season)) await this.loadSeasons(draft.season);
    } catch (e: any) {
      this.notificationService.showError(e?.message || 'Saving failed.');
    }
  }
}
