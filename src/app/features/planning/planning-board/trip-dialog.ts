import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { map, startWith } from 'rxjs/operators';

import { DEFAULT_TRIP_HOURS, Driver, Guide, Trip, Vehicle } from '../models/planning.model';
import { TripDetails, tripConflicts } from '../services/planning.services';

export interface TripDialogData {
  trip: Trip | null; // null = new trip
  vehicles: Vehicle[];
  drivers: Driver[];
  guides: Guide[];
  otherTrips: Trip[]; // trips of the same day, for overlap warnings
  selectedCount: number; // reservations that will be put on a new trip
}

export type TripDialogResult = TripDetails;

@Component({
  selector: 'app-trip-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ data.trip ? 'Edit trip' : 'New trip' }}</h2>
    <mat-dialog-content [formGroup]="form" class="trip-form">
      @if (!data.trip && data.selectedCount > 0) {
        <p class="hint">{{ data.selectedCount }} selected reservation(s) will be put on this trip.</p>
      }
      <mat-form-field appearance="outline">
        <mat-label>Driver</mat-label>
        <mat-select formControlName="driverId" (selectionChange)="onDriver($event.value)">
          <mat-option [value]="null">Not yet</mat-option>
          @for (d of data.drivers; track d.id) {
            <mat-option [value]="d.id">{{ d.name }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Vehicle</mat-label>
        <mat-select formControlName="vehicleId">
          <mat-option [value]="null">Not yet</mat-option>
          @for (v of data.vehicles; track v.id) {
            <mat-option [value]="v.id">{{ v.name }} · {{ v.capacity }} seats</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Guide</mat-label>
        <mat-select formControlName="guideId">
          <mat-option [value]="null">None</mat-option>
          @for (g of data.guides; track g.id) {
            <mat-option [value]="g.id">{{ g.name }}{{ g.languages.length ? ' · ' + g.languages.join(', ') : '' }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Name (optional)</mat-label>
        <input matInput formControlName="name" placeholder="e.g. North arrivals" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Start time</mat-label>
        <input matInput type="time" formControlName="startTime" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>End time</mat-label>
        <input matInput type="time" formControlName="endTime" />
        <mat-hint>Empty: {{ defaultHours }} h after start</mat-hint>
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Remarks for the driver</mat-label>
        <textarea matInput formControlName="remarks"></textarea>
      </mat-form-field>

      @if (conflicts$ | async; as conflicts) {
        @if (conflicts.length > 0) {
          <div class="conflicts full">
            @for (c of conflicts; track c) {
              <div><mat-icon inline>warning</mat-icon> {{ c }}</div>
            }
          </div>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" (click)="save()">Save</button>
    </mat-dialog-actions>
  `,
  styles: [
    `.trip-form { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; min-width: min(560px, 80vw); }
     .full, .hint { grid-column: 1 / -1; }
     .hint { margin: 0 0 12px; color: #5f6368; }
     .conflicts { margin-top: 8px; padding: 8px 12px; border-radius: var(--tz-radius-md); background: #fff3e0; color: #e65100; }`,
  ],
})
export class TripDialogComponent {
  private fb = inject(FormBuilder);
  readonly defaultHours = DEFAULT_TRIP_HOURS;

  form = this.fb.group({
    driverId: [null as string | null],
    vehicleId: [null as string | null],
    guideId: [null as string | null],
    startTime: [null as string | null],
    endTime: [null as string | null],
    name: [null as string | null],
    remarks: [null as string | null],
  });

  /** Live warnings while the planner picks resources and times (saving is still allowed). */
  conflicts$ = this.form.valueChanges.pipe(
    startWith(null),
    map(() => tripConflicts({ id: this.data.trip?.id ?? '', ...this.details() }, this.data.otherTrips)),
  );

  constructor(
    private dialogRef: MatDialogRef<TripDialogComponent, TripDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: TripDialogData,
  ) {
    if (data.trip) {
      this.form.patchValue({
        driverId: data.trip.driverId,
        vehicleId: data.trip.vehicleId,
        guideId: data.trip.guideId ?? null,
        startTime: data.trip.startTime,
        endTime: data.trip.endTime ?? null,
        name: data.trip.name,
        remarks: data.trip.remarks,
      });
    }
  }

  /** A driver's usual vehicle is suggested when no vehicle is chosen yet. */
  onDriver(driverId: string | null): void {
    const driver = this.data.drivers.find((d) => d.id === driverId);
    if (driver?.defaultVehicleId && !this.form.value.vehicleId) {
      this.form.patchValue({ vehicleId: driver.defaultVehicleId });
    }
  }

  private details(): TripDetails {
    const v = this.form.value;
    const vehicle = this.data.vehicles.find((x) => x.id === v.vehicleId) ?? null;
    const driver = this.data.drivers.find((x) => x.id === v.driverId) ?? null;
    const guide = this.data.guides.find((x) => x.id === v.guideId) ?? null;
    return {
      name: v.name?.trim() || null,
      startTime: v.startTime || null,
      endTime: v.endTime || null,
      vehicleId: vehicle?.id ?? null,
      vehicleName: vehicle?.name ?? null,
      vehicleCapacity: vehicle?.capacity ?? null,
      driverId: driver?.id ?? null,
      driverName: driver?.name ?? null,
      driverPhone: driver?.phone ?? null,
      guideId: guide?.id ?? null,
      guideName: guide?.name ?? null,
      guidePhone: guide?.phone ?? null,
      remarks: v.remarks?.trim() || null,
    };
  }

  save(): void {
    this.dialogRef.close(this.details());
  }
}
