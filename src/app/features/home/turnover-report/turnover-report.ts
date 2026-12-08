import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { Firestore, collection, getDocs, query, where } from '@angular/fire/firestore';
import { firstValueFrom } from 'rxjs';
import { filter, first } from 'rxjs/operators';
import Chart from 'chart.js/auto';

import { AuthService } from '../../../core/auth/auth.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { CurrencyService } from '../../../core/services/currency.service';
import { PartnerService } from '../../partners/services/partner.service';
import { ReservationService } from '../../reservations/services/reservation.service';
import {
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationPurpose,
  ReservationStatus,
  ReservationType,
} from '../../reservations/models/reservation.model';

// Same palette as the rest of the dashboard: one hue for magnitude.
const VIZ = { bar: '#2a78d6', muted: '#898781', grid: '#e1e0d9', ink: '#52514e' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NO_COUNTRY = 'No country';

interface PivotRow {
  key: string;
  name: string;
  months: number[];
  total: number;
}

interface CountryRow extends PivotRow {
  tourOperators: PivotRow[];
}

interface ShareRow {
  label: string;
  value: number;
  count: number;
  share: number; // 0..1 of the largest row
}

/**
 * Turnover of a year, in the company's base currency, by service date:
 * the "Turnover per TO / Country" report (country › tour operator × month),
 * with the month, service type and channel breakdowns.
 */
@Component({
  selector: 'app-turnover-report',
  standalone: true,
  imports: [CommonModule, MatCardModule, MatIconModule, MatButtonModule],
  templateUrl: './turnover-report.html',
  styleUrls: ['./turnover-report.scss'],
})
export class TurnoverReportComponent implements OnInit, AfterViewInit, OnDestroy {
  private firestore = inject(Firestore);
  private auth = inject(AuthService);
  private companySettings = inject(CompanySettingsService);
  private currencyService = inject(CurrencyService);
  private partnerService = inject(PartnerService);
  private reservationService = inject(ReservationService);

  @ViewChild('monthChart') monthCanvas?: ElementRef<HTMLCanvasElement>;

  readonly months = MONTHS;
  year = 2026;
  loading = true;
  error: string | null = null;
  currency = 'MUR';

  kpi = { turnover: 0, services: 0, files: 0, tourOperators: 0 };
  monthTotals: number[] = new Array(12).fill(0);
  countries: CountryRow[] = [];
  byType: ShareRow[] = [];
  byChannel: ShareRow[] = [];
  expanded = new Set<string>();

  private chart?: Chart;
  private viewReady = false;
  private loadId = 0;

  ngOnInit(): void {
    this.load();
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.renderChart();
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  changeYear(delta: number): void {
    this.year += delta;
    this.expanded.clear();
    this.load();
  }

  toggle(country: string): void {
    if (this.expanded.has(country)) this.expanded.delete(country);
    else this.expanded.add(country);
  }

  expandAll(open: boolean): void {
    this.expanded = open ? new Set(this.countries.map((c) => c.key)) : new Set();
  }

  private async load(): Promise<void> {
    const id = ++this.loadId;
    this.loading = true;
    this.error = null;
    try {
      const profile = await firstValueFrom(
        this.auth.userProfileState$.pipe(filter((p) => !!p?.companyId), first()),
      );
      const companyId = profile!.companyId;
      const [reservations, partners, currencies, baseCurrency, channelOrders] = await Promise.all([
        firstValueFrom(
          this.reservationService.getByDateRange(new Date(this.year, 0, 1), new Date(this.year, 11, 31)),
        ),
        firstValueFrom(this.partnerService.getAll()),
        firstValueFrom(this.currencyService.getAll()),
        firstValueFrom(this.companySettings.baseCurrency$),
        // Most orders are RESERVATIONS: only the other channels are read.
        getDocs(
          query(
            collection(this.firestore, 'sales-orders'),
            where('companyId', '==', companyId),
            where('category', 'in', ['SALESREP', 'B2B']),
          ),
        ),
      ]);
      if (id !== this.loadId) return;

      this.currency = baseCurrency;
      const rates = new Map<string, number>([[baseCurrency, 1]]);
      for (const c of currencies) if (c.exchangeRate) rates.set(c.name, c.exchangeRate);
      const partnerById = new Map(partners.map((p) => [p.id, p]));
      const channelByOrder = new Map<string, string>();
      channelOrders.forEach((d) => channelByOrder.set(d.id, d.get('category')));

      this.compute(reservations, (r) => this.amountInBase(r, baseCurrency, rates), partnerById, channelByOrder);
    } catch (e) {
      console.error('Turnover report failed to load', e);
      if (id === this.loadId) this.error = 'The report could not be loaded.';
    } finally {
      if (id === this.loadId) {
        this.loading = false;
        setTimeout(() => this.renderChart());
      }
    }
  }

  /** Imported Kreola reservations carry their price in MUR; others are converted at today's rate. */
  private amountInBase(r: Reservation, base: string, rates: Map<string, number>): number {
    const kreolaMur = (r as any).extensions?.kreola?.totalPriceMUR;
    if (base === 'MUR' && typeof kreolaMur === 'number' && kreolaMur > 0) return kreolaMur;
    const rate = rates.get(r.currencyName) ?? (r.currencyName === base ? 1 : null);
    return (r.totalPrice ?? 0) * (rate ?? 1);
  }

  private compute(
    reservations: Reservation[],
    amountOf: (r: Reservation) => number,
    partnerById: Map<string, { name: string; contactInfo?: { country?: string } }>,
    channelByOrder: Map<string, string>,
  ): void {
    const countries = new Map<string, CountryRow>();
    const types = new Map<string, ShareRow>();
    const channels = new Map<string, ShareRow>();
    const files = new Set<string>();
    const tos = new Set<string>();
    const monthTotals = new Array(12).fill(0);
    let turnover = 0;
    let services = 0;

    const add = (map: Map<string, ShareRow>, label: string, value: number) => {
      const row = map.get(label) ?? { label, value: 0, count: 0, share: 0 };
      row.value += value;
      row.count++;
      map.set(label, row);
    };

    for (const r of reservations) {
      // Staff transfers are not sold: they have no turnover.
      if (r.status === ReservationStatus.CANCELLED || !r.date || r.purpose === ReservationPurpose.STAFF) continue;
      if ((r as any).documentStatus === 'DELETED') continue;
      const d = r.date.toDate();
      if (d.getFullYear() !== this.year) continue;
      const m = d.getMonth();
      const amount = amountOf(r);

      turnover += amount;
      services++;
      monthTotals[m] += amount;
      if (r.salesOrderId) files.add(r.salesOrderId);

      const toId = r.tourOperatorId ?? '';
      if (toId) tos.add(toId);
      const to = toId ? partnerById.get(toId) : undefined;
      const countryName = to?.contactInfo?.country?.trim() || NO_COUNTRY;
      const toName = to?.name ?? (toId ? 'Unknown tour operator' : 'No tour operator');

      let country = countries.get(countryName);
      if (!country) {
        country = { key: countryName, name: countryName, months: new Array(12).fill(0), total: 0, tourOperators: [] };
        countries.set(countryName, country);
      }
      country.months[m] += amount;
      country.total += amount;
      let toRow = country.tourOperators.find((t) => t.key === (toId || toName));
      if (!toRow) {
        toRow = { key: toId || toName, name: toName, months: new Array(12).fill(0), total: 0 };
        country.tourOperators.push(toRow);
      }
      toRow.months[m] += amount;
      toRow.total += amount;

      add(types, RESERVATION_TYPE_LABELS[r.type as ReservationType] ?? r.type, amount);
      const channel = channelByOrder.get(r.salesOrderId);
      add(channels, channel === 'SALESREP' ? 'Sales reps' : channel === 'B2B' ? 'B2B portal' : 'Reservations', amount);
    }

    const byTotal = (a: PivotRow, b: PivotRow) => b.total - a.total;
    this.countries = [...countries.values()].sort((a, b) =>
      a.key === NO_COUNTRY ? 1 : b.key === NO_COUNTRY ? -1 : byTotal(a, b),
    );
    this.countries.forEach((c) => c.tourOperators.sort(byTotal));
    this.monthTotals = monthTotals;
    this.kpi = { turnover, services, files: files.size, tourOperators: tos.size };
    this.byType = this.shares(types);
    this.byChannel = this.shares(channels);
  }

  private shares(map: Map<string, ShareRow>): ShareRow[] {
    const rows = [...map.values()].sort((a, b) => b.value - a.value);
    const max = rows[0]?.value || 1;
    return rows.map((r) => ({ ...r, share: Math.max(0, r.value) / max }));
  }

  private renderChart(): void {
    if (!this.viewReady || this.loading) return;
    this.chart?.destroy();
    this.chart = undefined;
    const ctx = this.monthCanvas?.nativeElement.getContext('2d');
    if (!ctx || this.kpi.services === 0) return;
    const fmt = (v: number) => Math.round(v).toLocaleString('en-GB');
    const compact = (v: number) =>
      Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 1 })}M`
        : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)}k` : String(v);

    this.chart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: MONTHS,
        datasets: [
          {
            label: 'Turnover',
            data: this.monthTotals.map((v) => Math.round(v)),
            backgroundColor: VIZ.bar,
            borderRadius: 4,
            maxBarThickness: 32,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { grid: { display: false }, ticks: { color: VIZ.muted }, border: { color: VIZ.grid } },
          y: {
            beginAtZero: true,
            grid: { color: VIZ.grid },
            border: { display: false },
            ticks: { color: VIZ.muted, callback: (v) => compact(Number(v)) },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => `${items[0].label} ${this.year}`,
              label: (item) => ` ${this.currency} ${fmt(item.parsed.y ?? 0)}`,
            },
          },
        },
      },
    });
  }
}
