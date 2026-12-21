import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { addOnsLabel, withChargedAddOnRows } from '../../../add-ons/utils/add-on.util';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { CompanySettingsService } from '../../../../core/services/company-settings.service';
import { Company } from '../../../../core/models/company.model';
import { Payment, PAYMENT_METHOD_LABELS } from '../../../payments/models/payment.model';
import { PaymentService } from '../../../payments/services/payment.service';
import {
  RESERVATION_TYPE_LABELS,
  Reservation,
  ReservationStatus,
} from '../../../reservations/models/reservation.model';
import { ReservationService } from '../../../reservations/services/reservation.service';
import { SalesOrder } from '../../models/sales-order.model';
import { SalesOrderService } from '../../services/sales-order.service';

/** VAT rate as a fraction: company.vat may be stored as 15 or 0.15. */
function vatFraction(company: Company | null): number {
  const v = company?.vat ?? 0;
  return v > 1 ? v / 100 : v;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Printable invoice or vouchers of a sales order (route data `doc`):
 * /sales-orders/:id/invoice and /sales-orders/:id/vouchers. Prices are VAT
 * inclusive; the invoice shows the VAT part using the company's VAT rate.
 */
@Component({
  selector: 'app-sales-order-print',
  standalone: true,
  imports: [CommonModule, RouterModule, MatButtonModule, MatIconModule],
  templateUrl: './sales-order-print.html',
  styleUrls: ['./sales-order-print.scss'],
})
export class SalesOrderPrintComponent {
  private route = inject(ActivatedRoute);
  private salesOrderService = inject(SalesOrderService);
  private reservationService = inject(ReservationService);
  private paymentService = inject(PaymentService);
  private companySettings = inject(CompanySettingsService);

  readonly typeLabels = RESERVATION_TYPE_LABELS;
  readonly methodLabels = PAYMENT_METHOD_LABELS;
  readonly doc: 'invoice' | 'vouchers' = this.route.snapshot.data['doc'] ?? 'invoice';

  vm$ = this.route.paramMap.pipe(
    map((p) => p.get('id')!),
    switchMap((id) =>
      combineLatest([
        this.salesOrderService.get(id),
        this.reservationService.getBySalesOrder(id),
        this.paymentService.getBySalesOrder(id),
        this.companySettings.company$,
      ]),
    ),
    map(([order, reservations, payments, company]) => this.build(order, reservations, payments, company)),
  );

  constructor() {}

  readonly addOnsLabel = addOnsLabel;

  print(): void {
    window.print();
  }

  paxLabel(r: Reservation): string {
    return `${r.pax?.adult ?? 0} A · ${r.pax?.child ?? 0} C · ${r.pax?.infant ?? 0} I`;
  }

  voucherNo(r: Reservation): string {
    return `V-${r.id.slice(0, 8).toUpperCase()}`;
  }

  dateOf(r: Reservation): Date | null {
    return (r.date ?? r.startDate)?.toDate() ?? null;
  }

  private build(order: SalesOrder, reservations: Reservation[], payments: Payment[], company: Company | null) {
    const services = reservations
      .filter((r) => r.status !== ReservationStatus.CANCELLED)
      .sort((a, b) => (this.dateOf(a)?.getTime() ?? 0) - (this.dateOf(b)?.getTime() ?? 0));
    const lines = withChargedAddOnRows(services);
    const total = round2(lines.reduce((s, r) => s + (r.totalPrice || 0), 0));
    const vat = vatFraction(company);
    const vatAmount = round2(total - total / (1 + vat));
    const paid = round2(
      payments.filter((p) => p.currencyName === order.currencyName).reduce((s, p) => s + p.amount, 0),
    );
    return {
      order,
      company,
      lines,
      services,
      payments: [...payments].sort((a, b) => a.paidAt.toMillis() - b.paidAt.toMillis()),
      total,
      vatPercent: round2(vat * 100),
      vatAmount,
      totalExcl: round2(total - vatAmount),
      paid,
      balance: round2(total - paid),
      otherCurrencyPayments: payments.some((p) => p.currencyName !== order.currencyName),
    };
  }
}
