import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { BehaviorSubject, combineLatest, firstValueFrom } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { AuthService } from '../../../core/auth/auth.service';
import { PermissionService } from '../../../core/auth/permission.service';
import { NotificationService } from '../../../core/services/notification.service';
import { UserProfile } from '../../../core/models/user-profile.model';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import {
  Reservation,
  ReservationStatus,
  ReservationType,
  SalesRepMeeting,
} from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { SalesRepDirectoryService } from '../services/sales-rep.services';
import { SALES_REPS_FEATURE } from '../sales-rep-page/sales-rep-page';
import { MeetingDialogComponent, MeetingDialogData, MeetingDialogResult } from './meeting-dialog';
import { Timestamp } from '@angular/fire/firestore';

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function dayParam(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface ArrivalRow {
  reservation: Reservation;
  hotel: Partner | null; // drop-off hotel
  suggestedRepId: string | null; // the hotel's sales rep
  meeting: SalesRepMeeting | null;
}

interface RepCount {
  name: string;
  arrivals: number;
  withMeeting: number;
}

/**
 * Arrivals of a day: who welcomes each guest (the hotel's sales rep by
 * default), when and where they meet, and the welcome letters to print.
 */
@Component({
  selector: 'app-meetings-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    ListPageComponent,
  ],
  templateUrl: './meetings-page.html',
  styleUrls: ['./meetings-page.scss'],
})
export class MeetingsPageComponent {
  private reservationService = inject(ReservationService);
  private partnerService = inject(PartnerService);
  private notificationService = inject(NotificationService);
  private authService = inject(AuthService);
  private dialog = inject(MatDialog);
  private router = inject(Router);

  date = addDays(new Date(), 1); // tomorrow's arrivals
  private date$ = new BehaviorSubject<Date>(this.date);
  repFilter: string | 'ALL' | 'NONE' = 'ALL';
  selected = new Set<string>();
  busy = false;
  isAdmin = false;
  reps: UserProfile[] = [];

  vm$ = combineLatest([
    this.date$.pipe(switchMap((d) => this.reservationService.getByDateRange(d, d))),
    this.partnerService.getAll(),
    inject(SalesRepDirectoryService).salesReps$,
    inject(PermissionService).hasAccess(SALES_REPS_FEATURE, 'admin'),
  ]).pipe(
    map(([reservations, partners, reps, admin]) => {
      this.isAdmin = admin;
      this.reps = reps;
      const me = this.authService.currentUserProfile;
      // A sales rep (not admin) only works on their own arrivals.
      if (!admin && me && this.repFilter === 'ALL') this.repFilter = me.id;

      const hotels = new Map(
        partners.filter((p) => p.type === PartnerType.HOTEL).map((p) => [p.name.trim().toLowerCase(), p]),
      );
      const rows: ArrivalRow[] = reservations
        .filter((r) => r.type === ReservationType.ARRIVAL && r.status !== ReservationStatus.CANCELLED)
        .map((r) => {
          const hotel = hotels.get((r.toLocation ?? '').trim().toLowerCase()) ?? null;
          return {
            reservation: r,
            hotel,
            suggestedRepId: hotel?.salesRepUserId ?? null,
            meeting: r.meeting ?? null,
          };
        })
        .sort(
          (a, b) =>
            (a.hotel?.name ?? a.reservation.toLocation ?? '').localeCompare(b.hotel?.name ?? b.reservation.toLocation ?? '') ||
            (a.reservation.flightTime ?? '').localeCompare(b.reservation.flightTime ?? ''),
        );

      const counts = new Map<string, RepCount>();
      for (const row of rows) {
        const name = row.meeting?.salesRepName ?? 'No sales rep';
        const c = counts.get(name) ?? { name, arrivals: 0, withMeeting: 0 };
        c.arrivals++;
        if (row.meeting?.date && row.meeting.time) c.withMeeting++;
        counts.set(name, c);
      }

      const visible = rows.filter((row) => {
        if (this.repFilter === 'ALL') return true;
        if (this.repFilter === 'NONE') return !row.meeting?.salesRepUserId;
        return row.meeting?.salesRepUserId === this.repFilter;
      });
      const ids = new Set(visible.map((r) => r.reservation.id));
      for (const id of [...this.selected]) if (!ids.has(id)) this.selected.delete(id);

      return {
        rows: visible,
        allRows: rows,
        counts: [...counts.values()].sort((a, b) => a.name.localeCompare(b.name)),
        withoutRep: rows.filter((r) => !r.meeting?.salesRepUserId && r.suggestedRepId).length,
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

  refresh(): void {
    this.date$.next(this.date);
  }

  toggle(id: string): void {
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
  }

  toggleAll(rows: ArrivalRow[]): void {
    const all = rows.every((r) => this.selected.has(r.reservation.id));
    rows.forEach((r) => (all ? this.selected.delete(r.reservation.id) : this.selected.add(r.reservation.id)));
  }

  repName(id: string | null | undefined): string {
    return this.reps.find((r) => r.id === id)?.displayName ?? '';
  }

  /** Gives every arrival without a rep the sales rep of its hotel. */
  async assignHotelReps(rows: ArrivalRow[]): Promise<void> {
    const targets = rows.filter((r) => !r.meeting?.salesRepUserId && r.suggestedRepId);
    if (targets.length === 0) return;
    await this.run(
      () =>
        this.reservationService.patchMany(
          targets.map((row) => ({ id: row.reservation.id, data: { meeting: this.meetingWith(row, { salesRepUserId: row.suggestedRepId }) } })),
        ),
      `${targets.length} arrival(s) assigned to their hotel's sales rep.`,
    );
  }

  async editMeeting(rows: ArrivalRow[]): Promise<void> {
    if (rows.length === 0) return;
    const first = rows[0];
    const arrival = first.reservation.date?.toDate() ?? this.date;
    const data: MeetingDialogData = {
      count: rows.length,
      meeting: rows.length === 1 ? first.meeting : null,
      defaultDate: addDays(arrival, 1),
      reps: this.reps,
    };
    const result: MeetingDialogResult | undefined = await firstValueFrom(
      this.dialog.open(MeetingDialogComponent, { data }).afterClosed(),
    );
    if (!result) return;
    await this.run(
      () =>
        this.reservationService.patchMany(
          rows.map((row) => ({
            id: row.reservation.id,
            data: {
              meeting: this.meetingWith(row, {
                ...(result.salesRepUserId !== undefined ? { salesRepUserId: result.salesRepUserId } : {}),
                date: Timestamp.fromDate(result.date),
                time: result.time,
                location: result.location,
                ...(result.language ? { language: result.language } : {}),
                remarks: result.remarks,
              }),
            },
          })),
        ),
      `Meeting saved for ${rows.length} arrival(s).`,
    );
    this.selected.clear();
  }

  async setRep(row: ArrivalRow, repId: string | null): Promise<void> {
    await this.run(
      () => this.reservationService.patchMany([{ id: row.reservation.id, data: { meeting: this.meetingWith(row, { salesRepUserId: repId }) } }]),
      repId ? `Assigned to ${this.repName(repId)}.` : 'Sales rep removed.',
    );
  }

  /** Opens the welcome letters of the given arrivals (only those with a complete meeting). */
  printLetters(rows: ArrivalRow[]): void {
    const ids = rows.filter((r) => r.meeting?.date && r.meeting.time).map((r) => r.reservation.id);
    if (ids.length === 0) {
      this.notificationService.showError('None of these arrivals has a meeting yet.');
      return;
    }
    const url = this.router.serializeUrl(
      this.router.createUrlTree(['/sales-reps', 'letters', 'arrival'], {
        queryParams: { date: dayParam(this.date), ids: ids.join(',') },
      }),
    );
    window.open(url, '_blank');
  }

  selectedRows(rows: ArrivalRow[]): ArrivalRow[] {
    return rows.filter((r) => this.selected.has(r.reservation.id));
  }

  /** The row's meeting with changes applied; the rep's name and phone follow the rep id. */
  private meetingWith(row: ArrivalRow, changes: Partial<SalesRepMeeting>): SalesRepMeeting {
    const current: SalesRepMeeting = row.meeting ?? {
      salesRepUserId: null,
      salesRepName: null,
      salesRepPhone: null,
      date: null,
      time: null,
      location: null,
      language: 'EN',
      remarks: null,
      letterPrintedAt: null,
    };
    const next = { ...current, ...changes };
    const rep = this.reps.find((r) => r.id === next.salesRepUserId) ?? null;
    return { ...next, salesRepName: rep?.displayName ?? null, salesRepPhone: rep?.phone ?? null };
  }

  private async run(work: () => Promise<void>, message: string): Promise<void> {
    this.busy = true;
    try {
      await work();
      this.notificationService.showSuccess(message);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Saving failed.');
    } finally {
      this.busy = false;
    }
  }
}
