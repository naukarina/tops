import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { UserProfile } from '../../../core/models/user-profile.model';
import { LetterLanguage, SalesRepMeeting } from '../../reservations/models/reservation.model';
import { LETTER_LANGUAGES } from '../utils/letters.util';

export interface MeetingDialogData {
  count: number; // reservations the meeting is set for
  meeting: SalesRepMeeting | null; // current meeting (single reservation) for defaults
  defaultDate: Date | null; // e.g. the day after arrival
  reps: UserProfile[];
}

export interface MeetingDialogResult {
  salesRepUserId: string | null | undefined; // undefined = keep each reservation's rep
  date: Date;
  time: string;
  location: string;
  language: LetterLanguage | null; // null = keep each reservation's language
  remarks: string | null;
}

const KEEP = '__keep';

@Component({
  selector: 'app-meeting-dialog',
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
    <h2 mat-dialog-title>Welcome meeting{{ data.count > 1 ? ' · ' + data.count + ' arrivals' : '' }}</h2>
    <mat-dialog-content [formGroup]="form" class="grid">
      <mat-form-field appearance="outline" class="full">
        <mat-label>Sales rep</mat-label>
        <mat-select formControlName="salesRepUserId">
          @if (data.count > 1) { <mat-option [value]="KEEP">Keep each arrival's rep</mat-option> }
          <mat-option [value]="null">None</mat-option>
          @for (r of data.reps; track r.id) {
            <mat-option [value]="r.id">{{ r.displayName }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Date</mat-label>
        <input matInput [matDatepicker]="picker" formControlName="date" />
        <mat-datepicker-toggle matIconSuffix [for]="picker" />
        <mat-datepicker #picker />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Time</mat-label>
        <input matInput type="time" formControlName="time" />
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>Where</mat-label>
        <input matInput formControlName="location" placeholder="e.g. Hotel lobby" />
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Letter language</mat-label>
        <mat-select formControlName="language">
          @if (data.count > 1) { <mat-option [value]="KEEP">Keep each arrival's language</mat-option> }
          @for (l of languages; track l.value) {
            <mat-option [value]="l.value">{{ l.label }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline">
        <mat-label>Remarks (internal)</mat-label>
        <input matInput formControlName="remarks" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" [disabled]="form.invalid" (click)="save()">Save</button>
    </mat-dialog-actions>
  `,
  styles: [
    `.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; min-width: min(480px, 80vw); }
     .full { grid-column: 1 / -1; }`,
  ],
})
export class MeetingDialogComponent {
  private fb = inject(FormBuilder);
  readonly KEEP = KEEP;
  readonly languages = LETTER_LANGUAGES;

  form = this.fb.group({
    salesRepUserId: [null as string | null],
    date: [null as Date | null, Validators.required],
    time: ['10:00', Validators.required],
    location: ['Hotel lobby', Validators.required],
    language: ['EN' as string],
    remarks: [null as string | null],
  });

  constructor(
    private dialogRef: MatDialogRef<MeetingDialogComponent, MeetingDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: MeetingDialogData,
  ) {
    const m = data.meeting;
    const bulk = data.count > 1;
    this.form.patchValue({
      salesRepUserId: bulk ? KEEP : (m?.salesRepUserId ?? null),
      date: m?.date?.toDate() ?? data.defaultDate,
      time: m?.time ?? '10:00',
      location: m?.location ?? 'Hotel lobby',
      language: bulk ? KEEP : (m?.language ?? 'EN'),
      remarks: m?.remarks ?? null,
    });
  }

  save(): void {
    const v = this.form.getRawValue();
    this.dialogRef.close({
      salesRepUserId: v.salesRepUserId === KEEP ? undefined : v.salesRepUserId,
      date: v.date!,
      time: v.time!,
      location: v.location!.trim(),
      language: v.language === KEEP ? null : (v.language as LetterLanguage),
      remarks: v.remarks?.trim() || null,
    });
  }
}
