import { Injectable, inject } from '@angular/core';
import { Timestamp } from '@angular/fire/firestore';
import { Observable, firstValueFrom, map } from 'rxjs';

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { CurrencyName } from '../../../core/models/currency.model';
import { Partner } from '../../partners/models/partner.model';
import {
  ACTIVE_PO_STATUSES,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseOrderStatus,
  round2,
  summarizeLines,
} from '../models/purchase-order.model';
import { SupplierProposal } from '../utils/purchase-order-proposal.util';

/** The editable part of a purchase order (drafts). */
export interface PurchaseOrderDraft {
  supplierId: string;
  supplierName: string;
  supplierEmail: string | null;
  currencyName: CurrencyName;
  vatPercent: number;
  lines: PurchaseOrderLine[];
  remarks: string | null;
  internalRemarks: string | null;
}

@Injectable({ providedIn: 'root' })
export class PurchaseOrderService extends BaseService<PurchaseOrder> {
  private companySettings = inject(CompanySettingsService);

  constructor() {
    super('purchase-orders');
  }

  /** Keys of every reservation item already on a draft, issued, invoiced or paid PO. */
  orderedKeys(): Observable<Set<string>> {
    return this.getAll().pipe(
      map((pos) => {
        const keys = new Set<string>();
        for (const po of pos) {
          if (!ACTIVE_PO_STATUSES.includes(po.status)) continue;
          for (const k of po.lineKeys ?? []) keys.add(k);
        }
        return keys;
      }),
    );
  }

  /** VAT % a supplier charges: the company's rate when the supplier is VAT registered, else 0. */
  async defaultVatPercent(partner: Partner | undefined): Promise<number> {
    if (!partner?.taxinfo?.isVatRegistered) return 0;
    const company = await firstValueFrom(this.companySettings.company$);
    const v = company?.vat ?? 0;
    return round2(v > 1 ? v : v * 100);
  }

  /** One draft PO per supplier, all in one batch. Returns the new ids. */
  async createDrafts(proposals: SupplierProposal[], partners: Partner[]): Promise<string[]> {
    const currencyName = this.companySettings.baseCurrency;
    const ops: BatchWriteOp[] = [];
    const ids: string[] = [];
    for (const p of proposals) {
      if (p.lines.length === 0) continue;
      const vatPercent = await this.defaultVatPercent(partners.find((x) => x.id === p.supplierId));
      const ref = this.newRef();
      ids.push(ref.id);
      ops.push(
        this.createOp(
          this.newDocument({
            supplierId: p.supplierId,
            supplierName: p.supplierName,
            supplierEmail: p.supplierEmail,
            currencyName,
            vatPercent,
            lines: p.lines,
            remarks: null,
            internalRemarks: null,
          }),
          ref,
        ),
      );
    }
    await this.commitBatch(ops);
    return ids;
  }

  /** Creates (id null) or updates a draft. Returns its id. */
  async saveDraft(id: string | null, draft: PurchaseOrderDraft): Promise<string> {
    if (!draft.supplierId) throw new Error('Choose the supplier.');
    for (const l of draft.lines) {
      if (!l.description?.trim()) throw new Error('Every line needs a description.');
      if (!(l.qty > 0)) throw new Error(`Quantity of "${l.description}" must be more than 0.`);
    }
    const lines = draft.lines.map((l) => ({ ...l, total: round2(l.qty * l.unitCost) }));
    if (!id) {
      const ref = this.newRef();
      await this.commitBatch([this.createOp(this.newDocument({ ...draft, lines }), ref)]);
      return ref.id;
    }
    const current = await firstValueFrom(this.get(id));
    if (current.status !== PurchaseOrderStatus.DRAFT) throw new Error('Only draft purchase orders can be changed.');
    await this.commitBatch([
      this.updateOp(id, { ...draft, lines, ...summarizeLines(lines, draft.vatPercent) }),
    ]);
    return id;
  }

  async issue(po: PurchaseOrder): Promise<void> {
    this.expect(po, [PurchaseOrderStatus.DRAFT], 'issue');
    if (!po.lines.length) throw new Error('Add at least one line before issuing.');
    await this.commitBatch([this.updateOp(po.id, { status: PurchaseOrderStatus.ISSUED, issuedAt: Timestamp.now() })]);
  }

  /** Back to draft, e.g. to correct an issued PO before the supplier invoices it. */
  async reopen(po: PurchaseOrder): Promise<void> {
    this.expect(po, [PurchaseOrderStatus.ISSUED], 'reopen');
    await this.commitBatch([this.updateOp(po.id, { status: PurchaseOrderStatus.DRAFT, issuedAt: null })]);
  }

  async recordInvoice(po: PurchaseOrder, invoice: { number: string; date: Date; amount: number }): Promise<void> {
    this.expect(po, [PurchaseOrderStatus.ISSUED, PurchaseOrderStatus.INVOICED], 'record an invoice on');
    if (!invoice.number.trim()) throw new Error("Enter the supplier's invoice number.");
    if (!(invoice.amount >= 0)) throw new Error('Enter the invoiced amount.');
    await this.commitBatch([
      this.updateOp(po.id, {
        status: PurchaseOrderStatus.INVOICED,
        supplierInvoice: {
          number: invoice.number.trim(),
          date: Timestamp.fromDate(invoice.date),
          amount: round2(invoice.amount),
        },
      }),
    ]);
  }

  async markPaid(po: PurchaseOrder, paidAt: Date, paymentRef: string | null): Promise<void> {
    this.expect(po, [PurchaseOrderStatus.INVOICED], 'mark as paid');
    await this.commitBatch([
      this.updateOp(po.id, {
        status: PurchaseOrderStatus.PAID,
        paidAt: Timestamp.fromDate(paidAt),
        paymentRef: paymentRef?.trim() || null,
      }),
    ]);
  }

  /** Cancelled POs keep their number and lines, but their reservations can be ordered again. */
  async cancel(po: PurchaseOrder, reason: string): Promise<void> {
    this.expect(po, [PurchaseOrderStatus.DRAFT, PurchaseOrderStatus.ISSUED, PurchaseOrderStatus.INVOICED], 'cancel');
    if (!reason.trim()) throw new Error('Give a reason.');
    await this.commitBatch([
      this.updateOp(po.id, {
        status: PurchaseOrderStatus.CANCELLED,
        cancelledAt: Timestamp.now(),
        cancelReason: reason.trim(),
      }),
    ]);
  }

  private newDocument(draft: PurchaseOrderDraft): Partial<PurchaseOrder> {
    return {
      poNumber: -1,
      status: PurchaseOrderStatus.DRAFT,
      ...draft,
      ...summarizeLines(draft.lines, draft.vatPercent),
      issuedAt: null,
      supplierInvoice: null,
      paidAt: null,
      paymentRef: null,
      cancelledAt: null,
      cancelReason: null,
    };
  }

  private expect(po: PurchaseOrder, allowed: PurchaseOrderStatus[], action: string): void {
    if (!allowed.includes(po.status)) {
      throw new Error(`Cannot ${action} a purchase order that is ${po.status.toLowerCase()}.`);
    }
  }
}
