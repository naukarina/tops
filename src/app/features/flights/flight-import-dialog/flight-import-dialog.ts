import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

import { WEEKDAY_LABELS } from '../models/flight.model';
import { ParseResult, parseFlightSchedule } from '../utils/flight-schedule-parser';

/** Reads a schedule workbook in the browser and shows what will be imported. */
@Component({
  selector: 'app-flight-import-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>Import flight schedule</h2>
    <mat-dialog-content>
      <p class="hint">
        The airport's seasonal schedule (.xlsx): one sheet per weekday and direction ("MON ARR", "MON DEP" …) with
        the columns FLT NO, TIME, ROUTE and VALIDITY. Importing the same season again updates it.
      </p>
      <input #file type="file" accept=".xlsx" hidden (change)="read($any($event.target).files?.[0])" />
      <button mat-stroked-button type="button" (click)="file.click()" [disabled]="reading">
        <mat-icon>upload_file</mat-icon> {{ fileName || 'Choose file' }}
      </button>
      @if (reading) { <p>Reading…</p> }
      @if (error) { <p class="error">{{ error }}</p> }

      @if (result) {
        <mat-form-field appearance="outline" class="season">
          <mat-label>Season</mat-label>
          <input matInput [(ngModel)]="season" />
          <mat-hint>From the sheet title; years of dates without a year follow from it</mat-hint>
        </mat-form-field>
        <div class="summary">
          <div><strong>{{ result.flights.length }}</strong> flights from {{ result.sheetsRead.length }} sheets</div>
          <div>{{ arrivals }} arrivals · {{ departures }} departures · {{ flightNumbers }} flight numbers</div>
          <div>{{ firstDay | date: 'd MMM yyyy' }} – {{ lastDay | date: 'd MMM yyyy' }}</div>
        </div>
        @if (result.warnings.length) {
          <div class="warnings">
            <strong>{{ result.warnings.length }} warning(s)</strong>
            @for (w of result.warnings.slice(0, 30); track $index) { <div>{{ w }}</div> }
          </div>
        }
        <table>
          <tr><th>Day</th><th>Dir.</th><th>Flight</th><th>Time</th><th>Route</th><th>Valid</th></tr>
          @for (f of result.flights.slice(0, 12); track $index) {
            <tr>
              <td>{{ days[f.weekday] }}</td><td>{{ f.direction === 'ARRIVAL' ? 'ARR' : 'DEP' }}</td>
              <td>{{ f.flightNumber }}</td><td>{{ f.time }}</td><td>{{ f.route }}</td>
              <td>{{ f.validFrom | date: 'dd MMM yy' }} – {{ f.validTo | date: 'dd MMM yy' }}</td>
            </tr>
          }
        </table>
        @if (result.flights.length > 12) { <p class="hint">… and {{ result.flights.length - 12 }} more</p> }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="!result?.flights?.length || !season.trim()" (click)="confirm()">
        Import {{ result?.flights?.length ?? '' }} flights
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `.hint { color: #5f6368; font-size: 13px; }
     .error { color: #b71c1c; }
     .season { width: 260px; margin-top: 12px; display: block; }
     .summary { margin: 8px 0; font-size: 14px; }
     .warnings { margin: 8px 0; padding: 6px 10px; border-radius: var(--tz-radius-md); background: #fff3e0; color: #e65100; font-size: 12px; max-height: 160px; overflow: auto; }
     table { width: 100%; border-collapse: collapse; font-size: 12px; min-width: min(560px, 80vw); }
     th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid #eee; }`,
  ],
})
export class FlightImportDialogComponent {
  readonly days = WEEKDAY_LABELS;
  fileName = '';
  reading = false;
  error: string | null = null;
  result: ParseResult | null = null;
  season = '';

  constructor(private dialogRef: MatDialogRef<FlightImportDialogComponent, { season: string; result: ParseResult }>) {}

  get arrivals(): number {
    return this.result?.flights.filter((f) => f.direction === 'ARRIVAL').length ?? 0;
  }
  get departures(): number {
    return this.result?.flights.filter((f) => f.direction === 'DEPARTURE').length ?? 0;
  }
  get flightNumbers(): number {
    return new Set(this.result?.flights.map((f) => f.flightNumber)).size;
  }
  get firstDay(): Date | null {
    return this.result?.flights.reduce<Date | null>((m, f) => (!m || f.validFrom < m ? f.validFrom : m), null) ?? null;
  }
  get lastDay(): Date | null {
    return this.result?.flights.reduce<Date | null>((m, f) => (!m || f.validTo > m ? f.validTo : m), null) ?? null;
  }

  async read(file: File | undefined): Promise<void> {
    if (!file) return;
    this.fileName = file.name;
    this.reading = true;
    this.error = null;
    this.result = null;
    try {
      // Loaded only when importing, to keep it out of the main bundle.
      const { default: readXlsxFile } = await import('read-excel-file/browser');
      const sheets = (await readXlsxFile(file)) as unknown as { sheet: string; data: unknown[][] }[];
      this.result = parseFlightSchedule(sheets);
      this.season = this.result.season;
      if (this.result.flights.length === 0) {
        this.error = 'No flights found. Expected sheets named like "MON ARR" with a "FLT NO" header row.';
      }
    } catch (e: any) {
      this.error = `The file could not be read: ${e?.message ?? e}`;
    } finally {
      this.reading = false;
    }
  }

  confirm(): void {
    if (!this.result) return;
    const season = this.season.trim().toUpperCase();
    this.dialogRef.close({ season, result: { ...this.result, flights: this.result.flights.map((f) => ({ ...f, season })) } });
  }
}
