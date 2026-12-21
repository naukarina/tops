import { Component, EventEmitter, OnInit, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { map } from 'rxjs/operators';

import { SearchableSelectComponent } from '../../../../../shared/components/searchable-select/searchable-select';
import { PartnerType } from '../../../../partners/models/partner.model';
import { PartnerService } from '../../../../partners/services/partner.service';
import {
  DATE_SEARCHES,
  SalesOrderSearch,
  SalesOrderSearchType,
  defaultSearchEnd,
  maxSearchEnd,
} from '../../../utils/sales-order-search.util';

/** Search bar of the sales order list: the same searches as the old Kreola booking list. */
@Component({
  selector: 'app-sales-order-search',
  standalone: true,
  imports: [
    FormsModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
    MatSlideToggleModule,
    SearchableSelectComponent,
  ],
  template: `
    <div class="types" role="radiogroup" aria-label="Search by">
      @for (t of types; track t.value) {
        <label class="type" [class.selected]="type === t.value">
          <input type="radio" name="sales-order-search-type" [value]="t.value" [checked]="type === t.value"
            (change)="setType(t.value)" />
          {{ t.label }}
        </label>
      }
    </div>

    <div class="fields">
      @if (hasDates) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="date">
          <mat-label>{{ dateLabel }} from</mat-label>
          <input matInput [matDatepicker]="fromPicker" [ngModel]="from" (dateChange)="setFrom($event.value)" />
          <mat-datepicker-toggle matIconSuffix [for]="fromPicker"></mat-datepicker-toggle>
          <mat-datepicker #fromPicker></mat-datepicker>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="date">
          <mat-label>{{ dateLabel }} to</mat-label>
          <input matInput [matDatepicker]="toPicker" [ngModel]="to" (dateChange)="setTo($event.value)"
            [min]="from" [max]="maxTo" />
          <mat-datepicker-toggle matIconSuffix [for]="toPicker"></mat-datepicker-toggle>
          <mat-datepicker #toPicker></mat-datepicker>
        </mat-form-field>
      } @else {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
          <mat-label>{{ textLabel }}</mat-label>
          <input matInput [(ngModel)]="text" (ngModelChange)="emit()" autocomplete="off" />
        </mat-form-field>
      }
      @if (type === 'partner') {
        <app-searchable-select class="wide" label="Partner" [options]="tourOperators$" [searchable]="true"
          optionValue="id" optionText="name" subscriptSizing="dynamic" [(ngModel)]="partnerId"
          (ngModelChange)="emit()"></app-searchable-select>
        <mat-slide-toggle [(ngModel)]="finalizedOnly" (ngModelChange)="emit()">Finalized only</mat-slide-toggle>
      }
      @if (type === 'activityDate') {
        <span class="hint">Transfers, excursions and hotel check-ins, 7 days at most</span>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
        padding: 4px 16px 12px;
        --mat-form-field-container-height: 44px;
        --mat-form-field-container-vertical-padding: 10px;
      }
      .types {
        display: flex;
        flex-wrap: wrap;
        gap: 2px;
        padding: 4px;
        border-radius: var(--tz-radius-md);
        background: var(--tz-mint-soft);
      }
      .type {
        position: relative;
        padding: 8px 11px;
        border-radius: 9px;
        color: var(--tz-deep);
        font-size: 14px;
        line-height: 20px;
        white-space: nowrap;
        cursor: pointer;
        transition: background-color 0.15s;
      }
      .type:hover { background: var(--tz-mint-pale); }
      .type.selected {
        background: #fff;
        color: var(--tz-ink);
        font-weight: 500;
        box-shadow: 0 1px 3px rgba(61, 86, 136, 0.25);
      }
      .type input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
      .type:has(input:focus-visible) { outline: 2px solid var(--tz-deep); outline-offset: 1px; }
      /* Each field wraps on its own: the dates stay beside the tabs. */
      .fields { display: contents; }
      .date { width: 164px; }
      .wide { width: 280px; }
      .fields ::ng-deep .mat-mdc-icon-button.mat-mdc-button-base {
        width: 40px;
        height: 40px;
        padding: 8px;
      }
      .hint { flex-basis: 100%; color: #6c757d; font-size: 13px; }
    `,
  ],
})
export class SalesOrderSearchComponent implements OnInit {
  @Output() searchChange = new EventEmitter<SalesOrderSearch>();

  readonly types: { value: SalesOrderSearchType; label: string }[] = [
    { value: 'arrival', label: 'Arrival' },
    { value: 'departure', label: 'Departure' },
    { value: 'activityDate', label: 'Activity date' },
    { value: 'created', label: 'Created' },
    { value: 'fileRef', label: 'File ref' },
    { value: 'guestName', label: 'Guest name' },
    { value: 'partner', label: 'Partner' },
    { value: 'orderNumber', label: 'Order number' },
  ];

  /** Active tour operators, as in the old list. */
  readonly tourOperators$ = inject(PartnerService)
    .getAll()
    .pipe(
      map((partners) =>
        partners
          .filter((p) => p.type === PartnerType.TOUR_OPERATOR && p.isActive !== false)
          .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
      ),
    );

  type: SalesOrderSearchType = 'arrival';
  from: Date | null = null;
  to: Date | null = null;
  text = '';
  partnerId: string | null = null;
  finalizedOnly = false;

  ngOnInit(): void {
    this.setType('arrival');
  }

  get hasDates(): boolean {
    return DATE_SEARCHES.includes(this.type);
  }

  get dateLabel(): string {
    const labels: Partial<Record<SalesOrderSearchType, string>> = {
      departure: 'Departure',
      activityDate: 'Activity',
      created: 'Created',
    };
    return labels[this.type] ?? 'Arrival';
  }

  get textLabel(): string {
    return this.types.find((t) => t.value === this.type)!.label;
  }

  /** A week for activities, a month for the other searches. */
  get maxTo(): Date | null {
    return this.from ? maxSearchEnd(this.type, this.from) : null;
  }

  setType(type: SalesOrderSearchType): void {
    this.type = type;
    this.text = '';
    this.partnerId = null;
    this.finalizedOnly = false;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (type === 'created') {
      // Orders are created in the past: the last month, not the next one.
      this.from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
      this.to = today;
    } else {
      this.from = today;
      this.to = defaultSearchEnd(type, today);
    }
    this.emit();
  }

  setFrom(from: Date | null): void {
    this.from = from;
    if (from) this.to = defaultSearchEnd(this.type, from);
    this.emit();
  }

  setTo(to: Date | null): void {
    this.to = to;
    this.emit();
  }

  emit(): void {
    let to = this.to;
    // A typed date can go past the calendar's limit.
    if (this.maxTo && to && to > this.maxTo) to = this.to = this.maxTo;
    this.searchChange.emit({
      type: this.type,
      from: this.from,
      to,
      text: this.text,
      partnerId: this.partnerId,
      finalizedOnly: this.finalizedOnly,
    });
  }
}
