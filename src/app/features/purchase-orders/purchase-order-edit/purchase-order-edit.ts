import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Timestamp } from '@angular/fire/firestore';
import { Observable, Subscription, firstValueFrom, map } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';

import { CurrencyName } from '../../../core/models/currency.model';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { NotificationService } from '../../../core/services/notification.service';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { Reservation, ReservationStatus } from '../../reservations/models/reservation.model';
import { ReservationService } from '../../reservations/services/reservation.service';
import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import {
  PURCHASE_ORDER_STATUS_LABELS,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseOrderStatus,
  round2,
} from '../models/purchase-order.model';
import { PurchaseOrderService } from '../services/purchase-order.service';

/** A line while editing: the service date as a Date for the date picker. */
interface EditLine extends Omit<PurchaseOrderLine, 'serviceDate'> {
  serviceDate: Date | null;
}

@Component({
  selector: 'app-purchase-order-edit',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    SearchableSelectComponent,
  ],
  templateUrl: './purchase-order-edit.html',
  styleUrls: ['./purchase-order-edit.scss'],
})
export class PurchaseOrderEditComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(PurchaseOrderService);
  private partnerService = inject(PartnerService);
  private reservationService = inject(ReservationService);
  private companySettings = inject(CompanySettingsService);
  private notificationService = inject(NotificationService);

  readonly statusLabels = PURCHASE_ORDER_STATUS_LABELS;
  readonly currencies = Object.values(CurrencyName);

  /** Suppliers and hotels: who the company buys from. */
  suppliers$: Observable<Partner[]> = this.partnerService.getAll().pipe(
    map((ps) =>
      ps
        .filter((p) => (p.type === PartnerType.SUPPLIER || p.type === PartnerType.HOTEL) && p.isActive !== false)
        .sort((a, b) => a.name.localeCompare(b.name)),
    ),
  );

  id: string | null = null;
  po: PurchaseOrder | null = null; // the saved document (null for a new one)
  busy = false;

  // Editable draft
  supplierId: string | null = null;
  currencyName: CurrencyName = this.companySettings.baseCurrency;
  vatPercent = 0;
  remarks = '';
  internalRemarks = '';
  lines: EditLine[] = [];

  // Supplier invoice and payment forms
  invoiceNumber = '';
  invoiceDate: Date = new Date();
  invoiceAmount: number | null = null;
  paidAt: Date = new Date();
  paymentRef = '';

  /** reservationId → reservation, to flag lines whose reservation changed since. */
  private reservations = new Map<string, Reservation>();
  private sub?: Subscription;

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('id');
    if (!this.id) return;
    this.sub = this.service.get(this.id).subscribe((po) => {
      if (!po) return;
      const first = !this.po;
      this.po = po;
      // Keep unsaved edits when the document changes underneath (e.g. the number arrives).
      if (first) this.loadDraft(po);
      if (first) this.loadReservations(po);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get isDraft(): boolean {
    return !this.po || this.po.status === PurchaseOrderStatus.DRAFT;
  }

  /** Lines generated from reservations belong to this supplier's items: the supplier stays. */
  get hasGeneratedLines(): boolean {
    return this.lines.some((l) => !!l.key);
  }

  get title(): string {
    if (!this.po) return 'New purchase order';
    return this.po.poNumber > 0 ? `Purchase order #${this.po.poNumber}` : 'Purchase order';
  }

  get total(): number {
    return round2(this.lines.reduce((s, l) => s + this.lineTotal(l), 0));
  }

  get vatAmount(): number {
    const vat = (this.vatPercent || 0) / 100;
    return round2(this.total - this.total / (1 + vat));
  }

  lineTotal(l: EditLine): number {
    return round2((l.qty || 0) * (l.unitCost || 0));
  }

  /** Why a generated line may be out of date, or null. */
  lineWarning(l: EditLine): string | null {
    if (!l.reservationId || this.reservations.size === 0) return null;
    const r = this.reservations.get(l.reservationId);
    if (!r) return 'The reservation moved outside these dates or was deleted.';
    if (r.status === ReservationStatus.CANCELLED) return 'The reservation was cancelled.';
    const date = r.date?.toDate();
    if (date && l.serviceDate && date.toDateString() !== l.serviceDate.toDateString()) {
      return `The reservation now is on ${date.toLocaleDateString('en-GB')}.`;
    }
    return null;
  }

  get warningCount(): number {
    return this.lines.filter((l) => this.lineWarning(l)).length;
  }

  async onSupplierChange(id: string | null): Promise<void> {
    if (id === this.supplierId) return;
    this.supplierId = id;
    if (!id) return;
    const partner = (await firstValueFrom(this.suppliers$)).find((p) => p.id === id);
    this.vatPercent = await this.service.defaultVatPercent(partner);
  }

  addLine(): void {
    this.lines = [
      ...this.lines,
      {
        key: null,
        reservationId: null,
        salesOrderId: null,
        voucherRef: null,
        guestName: null,
        serviceDate: this.lines.at(-1)?.serviceDate ?? new Date(),
        itemId: null,
        description: '',
        unitType: null,
        qty: 1,
        unitCost: 0,
        total: 0,
      },
    ];
  }

  removeLine(index: number): void {
    this.lines = this.lines.filter((_, i) => i !== index);
  }

  save(): Promise<boolean> {
    return this.run(async () => {
      const supplier = (await firstValueFrom(this.suppliers$)).find((p) => p.id === this.supplierId);
      const id = await this.service.saveDraft(this.id, {
        supplierId: this.supplierId ?? '',
        supplierName: supplier?.name ?? this.po?.supplierName ?? '',
        supplierEmail: supplier?.contactInfo?.email ?? this.po?.supplierEmail ?? null,
        currencyName: this.currencyName,
        vatPercent: Number(this.vatPercent) || 0,
        lines: this.lines.map((l) => ({
          ...l,
          description: l.description?.trim() ?? '',
          qty: Number(l.qty) || 0,
          unitCost: Number(l.unitCost) || 0,
          total: this.lineTotal(l),
          serviceDate: l.serviceDate ? Timestamp.fromDate(l.serviceDate) : null,
        })),
        remarks: this.remarks.trim() || null,
        internalRemarks: this.internalRemarks.trim() || null,
      });
      this.notificationService.showSuccess('Purchase order saved.');
      if (!this.id) this.router.navigate(['/purchase-orders', 'edit', id]);
    });
  }

  async issue(): Promise<void> {
    if (!this.po) return;
    // Save pending edits first, so what is issued is what is on screen.
    if (!(await this.save())) return;
    const po = await firstValueFrom(this.service.get(this.po.id));
    await this.run(async () => {
      await this.service.issue(po);
      this.notificationService.showSuccess('Purchase order issued. Print it or send it to the supplier.');
    });
  }

  async reopen(): Promise<void> {
    if (!this.po || !confirm('Back to draft? Tell the supplier if you already sent it.')) return;
    await this.run(async () => {
      await this.service.reopen(this.po!);
      this.loadDraft({ ...this.po!, status: PurchaseOrderStatus.DRAFT });
    });
  }

  async recordInvoice(): Promise<void> {
    if (!this.po) return;
    await this.run(async () => {
      await this.service.recordInvoice(this.po!, {
        number: this.invoiceNumber,
        date: this.invoiceDate,
        amount: Number(this.invoiceAmount),
      });
      this.notificationService.showSuccess('Supplier invoice recorded.');
    });
  }

  async markPaid(): Promise<void> {
    if (!this.po) return;
    await this.run(async () => {
      await this.service.markPaid(this.po!, this.paidAt, this.paymentRef);
      this.notificationService.showSuccess('Marked as paid.');
    });
  }

  async cancelPo(): Promise<void> {
    if (!this.po) return;
    const reason = prompt('Why is this purchase order cancelled? Its reservations can then be ordered again.');
    if (reason === null) return;
    await this.run(async () => {
      await this.service.cancel(this.po!, reason);
      this.notificationService.showSuccess('Purchase order cancelled.');
    });
  }

  private loadDraft(po: PurchaseOrder): void {
    this.supplierId = po.supplierId;
    this.currencyName = po.currencyName;
    this.vatPercent = po.vatPercent ?? 0;
    this.remarks = po.remarks ?? '';
    this.internalRemarks = po.internalRemarks ?? '';
    this.lines = (po.lines ?? []).map((l) => ({ ...l, serviceDate: l.serviceDate?.toDate() ?? null }));
    this.invoiceNumber = po.supplierInvoice?.number ?? '';
    this.invoiceDate = po.supplierInvoice?.date?.toDate() ?? new Date();
    this.invoiceAmount = po.supplierInvoice?.amount ?? po.total;
    this.paymentRef = po.paymentRef ?? '';
  }

  private async loadReservations(po: PurchaseOrder): Promise<void> {
    if (!po.dateFrom || !po.lines.some((l) => l.reservationId)) return;
    try {
      const list = await firstValueFrom(
        this.reservationService.getByDateRange(po.dateFrom.toDate(), (po.dateTo ?? po.dateFrom).toDate()),
      );
      this.reservations = new Map(list.map((r) => [r.id, r]));
    } catch (error) {
      console.error('Could not check the reservations', error);
    }
  }

  /** Runs a user action with the busy flag and error message; true when it succeeded. */
  private async run(action: () => Promise<void>): Promise<boolean> {
    this.busy = true;
    try {
      await action();
      return true;
    } catch (error: any) {
      console.error(error);
      this.notificationService.showError(error?.message ?? 'Something went wrong.');
      return false;
    } finally {
      this.busy = false;
    }
  }
}
