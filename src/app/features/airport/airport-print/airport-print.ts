import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { Reservation, ReservationStatus, ReservationType } from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { plannedByLabel } from '../../reservations/utils/reservation-fulfillment.util';
import { addOnsLabel } from '../../add-ons/utils/add-on.util';

function parseDay(value: string | null): Date {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
}

/**
 * Printable airport sheet (all arrivals or departures of a day, by flight)
 * or name boards (one big guest-name sign per arrival).
 * /airport/print?date=yyyy-MM-dd&kind=arrivals|departures&mode=sheet|boards
 */
@Component({
  selector: 'app-airport-print',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule],
  template: `
    <div class="toolbar no-print">
      <button mat-flat-button color="primary" type="button" (click)="print()"><mat-icon>print</mat-icon> Print</button>
    </div>
    @if (vm$ | async; as vm) {
      @if (mode === 'boards') {
        @for (r of vm.rows; track r.id) {
          <section class="board">
            <div class="board-company">{{ vm.companyName }}</div>
            <div class="board-name">{{ r.guestName }}</div>
            <div class="board-sub">{{ r.flightNumber }} {{ r.flightTime }}</div>
          </section>
        } @empty { <p>No arrivals.</p> }
      } @else {
        <section class="sheet">
          <h1>{{ vm.companyName }} · {{ kind === 'arrivals' ? 'Arrivals' : 'Departures' }} · {{ vm.date | date: 'EEEE d MMMM yyyy' }}</h1>
          <table>
            <thead>
              <tr>
                <th>Flight</th>@if (kind === 'departures') { <th>Pickup</th> }
                <th>Guest</th><th>Pax</th><th>{{ kind === 'arrivals' ? 'To' : 'From' }}</th>
                <th>Transfer</th><th>Add-ons</th><th>Driver / vehicle</th><th>✓</th>
              </tr>
            </thead>
            <tbody>
              @for (r of vm.rows; track r.id) {
                <tr>
                  <td class="nowrap"><strong>{{ r.flightTime }}</strong> {{ r.flightNumber }}</td>
                  @if (kind === 'departures') { <td>{{ $any(r).fulfillment?.plannedPickupTime || r.pickupTime }}</td> }
                  <td>{{ r.guestName }}</td>
                  <td class="nowrap">{{ r.pax?.adult ?? 0 }}/{{ r.pax?.child ?? 0 }}/{{ r.pax?.infant ?? 0 }}</td>
                  <td>{{ kind === 'arrivals' ? r.toLocation : r.fromLocation }}</td>
                  <td>{{ r.productName }}<div class="sub">{{ planner(r) }}</div></td>
                  <td>{{ addOns(r) }}</td>
                  <td>{{ $any(r).fulfillment?.driverName || '' }}<div class="sub">{{ $any(r).fulfillment?.vehicleName || '' }}</div></td>
                  <td class="box"></td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
    }
  `,
  styles: [
    `:host { display: block; padding: 1rem; background: #fff; color: #000; }
     .toolbar { margin-bottom: 1rem; }
     h1 { font-size: 18px; margin: 0 0 8px; }
     table { width: 100%; border-collapse: collapse; font-size: 12px; }
     th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; vertical-align: top; }
     th { background: #eee; }
     .sub { font-size: 11px; color: #444; }
     .nowrap { white-space: nowrap; }
     .box { width: 28px; }
     .board { height: 90vh; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; border: 4px solid #000; margin-bottom: 1rem; }
     .board-company { font-size: 28px; font-weight: 600; }
     .board-name { font-size: 72px; font-weight: 800; line-height: 1.1; margin: 24px 16px; text-transform: uppercase; word-break: break-word; }
     .board-sub { font-size: 24px; color: #333; }
     @media print {
       :host { padding: 0; }
       .no-print { display: none !important; }
       .board { height: 95vh; margin: 0; page-break-after: always; }
       .board:last-of-type { page-break-after: auto; }
       th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
       @page { size: auto; }
     }`,
  ],
})
export class AirportPrintComponent {
  private route = inject(ActivatedRoute);
  private reservationService = inject(ReservationService);
  private company$ = inject(CompanySettingsService).company$;

  readonly kind = this.route.snapshot.queryParamMap.get('kind') === 'departures' ? 'departures' : 'arrivals';
  readonly mode = this.route.snapshot.queryParamMap.get('mode') === 'boards' ? 'boards' : 'sheet';

  vm$ = this.route.queryParamMap.pipe(
    map((p) => parseDay(p.get('date'))),
    switchMap((date) =>
      combineLatest([this.reservationService.getByDateRange(date, date), this.company$]).pipe(
        map(([reservations, company]) => {
          const type = this.kind === 'arrivals' ? ReservationType.ARRIVAL : ReservationType.DEPARTURE;
          const rows = reservations
            .filter((r) => r.type === type && r.status !== ReservationStatus.CANCELLED && r.status !== ReservationStatus.NO_SHOW)
            .sort((a, b) => (a.flightTime ?? '99:99').localeCompare(b.flightTime ?? '99:99'));
          return { date, rows, companyName: company?.name ?? '' };
        }),
      ),
    ),
  );

  addOns(r: Reservation): string {
    return addOnsLabel(r.addons);
  }

  planner(r: Reservation): string {
    return plannedByLabel(r);
  }

  print(): void {
    window.print();
  }
}
