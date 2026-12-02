import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { Timestamp } from '@angular/fire/firestore';
import { BehaviorSubject, combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { NotificationService } from '../../../core/services/notification.service';
import { PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import {
  DepartureLetter,
  LetterLanguage,
  Reservation,
  ReservationStatus,
  ReservationType,
} from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { LETTER_LANGUAGES } from '../utils/letters.util';
import { addDays, dayParam } from '../meetings/meetings-page';

interface DepartureRow {
  reservation: Reservation;
  pickupTime: string | null; // planned pickup, else the booked one
  repName: string | null; // the hotel's sales rep
  letter: DepartureLetter;
}

function defaultLetter(r: Reservation): DepartureLetter {
  return {
    language: r.departureLetter?.language ?? 'EN',
    remarks: r.departureLetter?.remarks ?? null,
    printedAt: r.departureLetter?.printedAt ?? null,
    deliveredAt: r.departureLetter?.deliveredAt ?? null,
  };
}

/** Departures of a day and their pickup letters: language, remarks, print, delivered. */
@Component({
  selector: 'app-departures-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    ListPageComponent,
  ],
  templateUrl: './departures-page.html',
  styleUrls: ['../meetings/meetings-page.scss'],
})
export class DeparturesPageComponent {
  private reservationService = inject(ReservationService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);

  readonly languages = LETTER_LANGUAGES;
  date = addDays(new Date(), 1);
  private date$ = new BehaviorSubject<Date>(this.date);
  selected = new Set<string>();
  busy = false;
  bulkLanguage: LetterLanguage = 'EN';

  vm$ = combineLatest([
    this.date$.pipe(switchMap((d) => this.reservationService.getByDateRange(d, d))),
    inject(PartnerService).getAll(),
  ]).pipe(
    map(([reservations, partners]) => {
      const hotels = new Map(
        partners.filter((p) => p.type === PartnerType.HOTEL).map((p) => [p.name.trim().toLowerCase(), p]),
      );
      const rows: DepartureRow[] = reservations
        .filter((r) => r.type === ReservationType.DEPARTURE && r.status !== ReservationStatus.CANCELLED)
        .map((r) => ({
          reservation: r,
          pickupTime: r.fulfillment?.plannedPickupTime || r.pickupTime || null,
          repName: hotels.get((r.fromLocation ?? '').trim().toLowerCase())?.salesRepName ?? null,
          letter: defaultLetter(r),
        }))
        .sort((a, b) => (a.pickupTime ?? '99:99').localeCompare(b.pickupTime ?? '99:99'));
      const ids = new Set(rows.map((r) => r.reservation.id));
      for (const id of [...this.selected]) if (!ids.has(id)) this.selected.delete(id);
      return {
        rows,
        missingPickup: rows.filter((r) => !r.pickupTime).length,
        delivered: rows.filter((r) => r.letter.deliveredAt).length,
      };
    }),
  );

  setDate(d: Date | null): void {
    if (!d) return;
    this.date = d;
    this.selected.clear();
    this.date$.next(d);
  }

  shift(days: number): void {
    this.setDate(addDays(this.date, days));
  }

  toggle(id: string): void {
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
  }

  toggleAll(rows: DepartureRow[]): void {
    const all = rows.every((r) => this.selected.has(r.reservation.id));
    rows.forEach((r) => (all ? this.selected.delete(r.reservation.id) : this.selected.add(r.reservation.id)));
  }

  selectedRows(rows: DepartureRow[]): DepartureRow[] {
    return rows.filter((r) => this.selected.has(r.reservation.id));
  }

  async setLanguage(rows: DepartureRow[], language: LetterLanguage): Promise<void> {
    await this.save(rows, { language }, `Language set for ${rows.length} letter(s).`);
  }

  async setRemarks(row: DepartureRow, remarks: string): Promise<void> {
    await this.save([row], { remarks: remarks.trim() || null }, 'Remarks saved.');
  }

  async markDelivered(rows: DepartureRow[], delivered: boolean): Promise<void> {
    await this.save(
      rows,
      { deliveredAt: delivered ? Timestamp.now() : null },
      delivered ? `${rows.length} letter(s) marked delivered.` : 'Marked not delivered.',
    );
  }

  printLetters(rows: DepartureRow[]): void {
    if (rows.length === 0) return;
    const url = this.router.serializeUrl(
      this.router.createUrlTree(['/sales-reps', 'letters', 'departure'], {
        queryParams: { date: dayParam(this.date), ids: rows.map((r) => r.reservation.id).join(',') },
      }),
    );
    window.open(url, '_blank');
  }

  private async save(rows: DepartureRow[], changes: Partial<DepartureLetter>, message: string): Promise<void> {
    this.busy = true;
    try {
      await this.reservationService.patchMany(
        rows.map((row) => ({ id: row.reservation.id, data: { departureLetter: { ...row.letter, ...changes } } })),
      );
      this.notificationService.showSuccess(message);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Saving failed.');
    } finally {
      this.busy = false;
    }
  }
}
