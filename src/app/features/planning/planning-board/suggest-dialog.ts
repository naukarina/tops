import { Component, Inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';

import { TripSuggestion, paxOf, planningTime } from '../utils/planning-groups.util';

export interface SuggestDialogData {
  suggestions: TripSuggestion[];
  seatsPerTrip: number;
}

/** Review of suggested trips: untick what you do not want, then create the rest in one go. */
@Component({
  selector: 'app-suggest-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatIconModule],
  template: `
    <h2 mat-dialog-title>Suggested trips</h2>
    <mat-dialog-content>
      <p class="hint">
        {{ data.suggestions.length }} trip(s) for {{ reservationCount }} reservation(s), at most
        {{ data.seatsPerTrip }} guests per shared trip. Private transfers get a trip of their own.
        Untick what you want to plan by hand. Drivers and vehicles are assigned afterwards.
      </p>
      <div class="bulk">
        <button mat-button type="button" (click)="setAll(true)">Select all</button>
        <button mat-button type="button" (click)="setAll(false)">Select none</button>
      </div>

      @for (s of data.suggestions; track s.key) {
        <div class="suggestion" [class.off]="!accepted.has(s.key)">
          <mat-checkbox [checked]="accepted.has(s.key)" (change)="toggle(s)" />
          <div class="body">
            <div class="title">
              <strong>{{ s.startTime || '--:--' }}</strong> · {{ s.name }}
              <span class="pax" [class.over]="s.overCapacity">{{ s.pax }} pax</span>
              @if (s.isPrivate) { <span class="tag">Private</span> }
            </div>
            <div class="rows">
              @for (r of s.reservations; track r.id) {
                <div class="row">
                  {{ time(r) }} · {{ r.guestName || '—' }} · {{ pax(r) }} pax ·
                  {{ r.fromLocation || '—' }} → {{ r.toLocation || '—' }}
                </div>
              }
            </div>
          </div>
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="accepted.size === 0" (click)="create()">
        Create {{ accepted.size }} trip(s)
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `.hint { margin: 0 0 8px; color: #5f6368; }
     .bulk { display: flex; gap: 4px; margin-bottom: 4px; }
     .suggestion { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-top: 1px solid #eee; }
     .suggestion.off { opacity: 0.45; }
     .body { flex: 1; min-width: 0; }
     .title { font-size: 14px; }
     .rows { margin-top: 2px; }
     .row { font-size: 12px; color: #5f6368; }
     .pax { margin-left: 6px; padding: 1px 8px; border-radius: 10px; background: var(--tz-blue); color: var(--tz-blue-ink); font-size: 12px; }
     .pax.over { background: #ffebee; color: #b71c1c; }
     .tag { margin-left: 6px; padding: 1px 8px; border-radius: 10px; background: #f3e5f5; color: #4a148c; font-size: 12px; }`,
  ],
})
export class SuggestDialogComponent {
  accepted: Set<string>;
  readonly pax = paxOf;

  constructor(
    private dialogRef: MatDialogRef<SuggestDialogComponent, TripSuggestion[]>,
    @Inject(MAT_DIALOG_DATA) public data: SuggestDialogData,
  ) {
    this.accepted = new Set(data.suggestions.map((s) => s.key));
  }

  get reservationCount(): number {
    return this.data.suggestions.reduce((n, s) => n + s.reservations.length, 0);
  }

  time(r: Parameters<typeof planningTime>[0]): string {
    return planningTime(r) ?? '--:--';
  }

  toggle(s: TripSuggestion): void {
    if (this.accepted.has(s.key)) this.accepted.delete(s.key);
    else this.accepted.add(s.key);
  }

  setAll(on: boolean): void {
    this.accepted = new Set(on ? this.data.suggestions.map((s) => s.key) : []);
  }

  create(): void {
    this.dialogRef.close(this.data.suggestions.filter((s) => this.accepted.has(s.key)));
  }
}
