import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Timestamp } from '@angular/fire/firestore';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { Company } from '../../../core/models/company.model';
import { UserProfile } from '../../../core/models/user-profile.model';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { NotificationService } from '../../../core/services/notification.service';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { LetterLanguage, Reservation } from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { SalesRepDirectoryService } from '../services/sales-rep.services';
import { LetterKind, LetterTexts, letterDate, letterText, renderLetter } from '../utils/letters.util';

interface Letter {
  reservation: Reservation;
  language: LetterLanguage;
  body: string;
}

function parseDay(value: string | null): Date {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
}

/**
 * Printable guest letters, one page each: /sales-reps/letters/arrival or
 * /departure, query params date (yyyy-MM-dd) and ids (reservation ids).
 */
@Component({
  selector: 'app-letters-print',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule],
  template: `
    <div class="toolbar no-print">
      <button mat-flat-button color="primary" type="button" (click)="print(letters)" [disabled]="!letters.length">
        <mat-icon>print</mat-icon> Print / save as PDF
      </button>
      <span class="hint">{{ letters.length }} letter(s)</span>
    </div>
    @if (vm$ | async; as vm) {
      @for (l of vm.letters; track l.reservation.id) {
        <section class="page">
          <header class="letterhead">
            <div class="company">{{ vm.company?.name }}</div>
            <div class="details">
              @if (vm.company?.letterhead?.address) { <div>{{ vm.company?.letterhead?.address }}</div> }
              @if (vm.company?.letterhead?.phone) { <div>{{ vm.company?.letterhead?.phone }}</div> }
            </div>
          </header>
          <div class="to">
            <strong>{{ l.reservation.guestName }}</strong>
            <div>{{ kind === 'arrival' ? l.reservation.toLocation : l.reservation.fromLocation }}</div>
          </div>
          <div class="body">{{ l.body }}</div>
        </section>
      } @empty {
        <p class="empty">No letters for this selection.</p>
      }
    }
  `,
  styles: [
    `:host { display: block; padding: 1rem; background: #fff; color: #000; }
     .toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 1rem; }
     .hint, .empty { color: #555; }
     .page { max-width: 700px; margin: 0 auto 2rem; font-size: 15px; line-height: 1.5; }
     .letterhead { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 6px; }
     .company { font-size: 20px; font-weight: 700; }
     .details { text-align: right; font-size: 12px; color: #333; }
     .to { margin: 24px 0 16px; }
     .body { white-space: pre-line; }
     @media print {
       :host { padding: 0; }
       .no-print { display: none !important; }
       .page { max-width: none; margin: 0; padding-top: 1cm; page-break-after: always; }
       .page:last-of-type { page-break-after: auto; }
     }`,
  ],
})
export class LettersPrintComponent {
  private route = inject(ActivatedRoute);
  private reservationService = inject(ReservationService);
  private notificationService = inject(NotificationService);
  private partnerService = inject(PartnerService);
  private salesRepDirectory = inject(SalesRepDirectoryService);
  private companySettings = inject(CompanySettingsService);

  readonly kind: LetterKind = this.route.snapshot.paramMap.get('kind') === 'departure' ? 'departure' : 'arrival';
  letters: Letter[] = [];

  vm$ = this.route.queryParamMap.pipe(
    switchMap((params) => {
      const date = parseDay(params.get('date'));
      const ids = new Set((params.get('ids') ?? '').split(',').filter(Boolean));
      return combineLatest([
        this.reservationService.getByDateRange(date, date),
        this.partnerService.getAll(),
        this.salesRepDirectory.salesReps$,
        this.companySettings.company$,
      ]).pipe(map(([reservations, partners, reps, company]) => this.build(reservations.filter((r) => ids.has(r.id)), partners, reps, company)));
    }),
  );

  /** Prints and records when each letter was printed. */
  async print(letters: Letter[]): Promise<void> {
    window.print();
    const now = Timestamp.now();
    try {
      await this.reservationService.patchMany(
        letters.map((l) => ({
          id: l.reservation.id,
          data:
            this.kind === 'arrival'
              ? { 'meeting.letterPrintedAt': now }
              : { departureLetter: { language: l.language, remarks: l.reservation.departureLetter?.remarks ?? null, deliveredAt: l.reservation.departureLetter?.deliveredAt ?? null, printedAt: now } },
        })),
      );
    } catch {
      this.notificationService.showError('Printed, but recording the print date failed.');
    }
  }

  private build(reservations: Reservation[], partners: Partner[], reps: UserProfile[], company: Company | null) {
    const hotels = new Map(
      partners.filter((p) => p.type === PartnerType.HOTEL).map((p) => [p.name.trim().toLowerCase(), p]),
    );
    const texts = (company?.letterTexts ?? null) as LetterTexts | null;
    const repPhone = (id: string | null | undefined) => reps.find((r) => r.id === id)?.phone ?? null;

    this.letters = reservations
      .sort((a, b) => (a.guestName ?? '').localeCompare(b.guestName ?? ''))
      .map((r) => {
        if (this.kind === 'arrival') {
          const m = r.meeting;
          const language = m?.language ?? 'EN';
          return {
            reservation: r,
            language,
            body: renderLetter(letterText('arrival', language, texts), {
              guest: r.guestName,
              hotel: r.toLocation,
              company: company?.name,
              rep: m?.salesRepName ?? company?.name,
              repPhone: m?.salesRepPhone ?? repPhone(m?.salesRepUserId) ?? company?.letterhead?.phone,
              meetingDate: letterDate(m?.date?.toDate(), language),
              meetingTime: m?.time,
              meetingLocation: m?.location,
            }),
          };
        }
        const language = r.departureLetter?.language ?? 'EN';
        const hotel = hotels.get((r.fromLocation ?? '').trim().toLowerCase());
        return {
          reservation: r,
          language,
          body: renderLetter(letterText('departure', language, texts), {
            guest: r.guestName,
            hotel: r.fromLocation,
            company: company?.name,
            rep: hotel?.salesRepName ?? company?.name, // no rep: "call <company> on …"
            repPhone: repPhone(hotel?.salesRepUserId) ?? company?.letterhead?.phone,
            date: letterDate(r.date?.toDate(), language),
            pickupTime: r.fulfillment?.plannedPickupTime || r.pickupTime,
            flight: r.flightNumber,
            flightTime: r.flightTime,
            remarks: r.departureLetter?.remarks,
          }),
        };
      });
    return { letters: this.letters, company };
  }
}
