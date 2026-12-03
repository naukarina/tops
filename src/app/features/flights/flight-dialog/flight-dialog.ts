import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { Flight, FlightDraft, WEEKDAY_LABELS, Weekday } from '../models/flight.model';

export interface FlightDialogData {
  flight: Flight | null; // null = new
  season: string;
}

@Component({
  selector: 'app-flight-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ data.flight ? 'Edit flight' : 'Add flight' }}</h2>
    <mat-dialog-content [formGroup]="form" class="grid">
      <mat-form-field appearance="outline">
        <mat-label>Flight number</mat-label>
        <input matInput formControlName="flightNumber" placeholder="MK015" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Airline</mat-label>
        <input matInput formControlName="airline" placeholder="AIR MAURITIUS" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Direction</mat-label>
        <mat-select formControlName="direction">
          <mat-option value="ARRIVAL">Arrival</mat-option>
          <mat-option value="DEPARTURE">Departure</mat-option>
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Weekday</mat-label>
        <mat-select formControlName="weekday">
          @for (d of weekdays; track d.value) { <mat-option [value]="d.value">{{ d.label }}</mat-option> }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Time (local)</mat-label>
        <input matInput type="time" formControlName="time" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>{{ form.value.direction === 'ARRIVAL' ? 'From (airport)' : 'To (airport)' }}</mat-label>
        <input matInput formControlName="route" placeholder="CDG" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Valid from</mat-label>
        <input matInput [matDatepicker]="from" formControlName="validFrom" />
        <mat-datepicker-toggle matIconSuffix [for]="from" />
        <mat-datepicker #from />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Valid to</mat-label>
        <input matInput [matDatepicker]="to" formControlName="validTo" [min]="form.value.validFrom" />
        <mat-datepicker-toggle matIconSuffix [for]="to" />
        <mat-datepicker #to />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Aircraft</mat-label>
        <input matInput formControlName="aircraft" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Season</mat-label>
        <input matInput formControlName="season" />
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Remarks</mat-label>
        <input matInput formControlName="remarks" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="form.invalid" (click)="save()">Save</button>
    </mat-dialog-actions>
  `,
  styles: [
    `.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; min-width: min(520px, 80vw); }
     .full { grid-column: 1 / -1; }`,
  ],
})
export class FlightDialogComponent {
  private fb = inject(FormBuilder);
  readonly weekdays = WEEKDAY_LABELS.map((label, value) => ({ value: value as Weekday, label }));

  form = this.fb.group({
    flightNumber: ['', Validators.required],
    airline: [''],
    direction: ['ARRIVAL' as 'ARRIVAL' | 'DEPARTURE', Validators.required],
    weekday: [1 as Weekday, Validators.required],
    time: ['', Validators.required],
    route: [''],
    validFrom: [null as Date | null, Validators.required],
    validTo: [null as Date | null, Validators.required],
    aircraft: [null as string | null],
    season: ['', Validators.required],
    remarks: [null as string | null],
  });

  constructor(
    private dialogRef: MatDialogRef<FlightDialogComponent, FlightDraft>,
    @Inject(MAT_DIALOG_DATA) public data: FlightDialogData,
  ) {
    const f = data.flight;
    this.form.patchValue(
      f
        ? {
            ...f,
            validFrom: f.validFrom.toDate(),
            validTo: f.validTo.toDate(),
          }
        : { season: data.season },
    );
  }

  save(): void {
    const v = this.form.getRawValue();
    this.dialogRef.close({
      season: v.season!.trim().toUpperCase(),
      direction: v.direction!,
      weekday: v.weekday!,
      flightNumber: v.flightNumber!.trim().toUpperCase().replace(/\s+/g, ''),
      airline: v.airline?.trim().toUpperCase() ?? '',
      time: v.time!,
      route: v.route?.trim().toUpperCase() ?? '',
      aircraft: v.aircraft?.trim() || null,
      validFrom: v.validFrom!,
      validTo: v.validTo!,
      source: this.data.flight?.source ?? 'MANUAL',
      remarks: v.remarks?.trim() || null,
    });
  }
}
