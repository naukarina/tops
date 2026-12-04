import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { NotificationService } from '../../../core/services/notification.service';
import { ItemService } from '../../items/services/item.service';
import { Partner } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { ProductService } from '../../products/services/product.service';
import { ReservationService } from '../../reservations/services/reservation.service';
import { round2 } from '../models/purchase-order.model';
import { PurchaseOrderService } from '../services/purchase-order.service';
import { Proposal, proposePurchaseOrders } from '../utils/purchase-order-proposal.util';

/**
 * Proposes draft purchase orders for a period: what the reservations cost,
 * grouped by supplier, without what is already on a purchase order. The user
 * picks the suppliers and creates the drafts.
 */
@Component({
  selector: 'app-purchase-order-generate',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  templateUrl: './purchase-order-generate.html',
  styleUrls: ['./purchase-order-generate.scss'],
})
export class PurchaseOrderGenerateComponent {
  private reservationService = inject(ReservationService);
  private productService = inject(ProductService);
  private itemService = inject(ItemService);
  private partnerService = inject(PartnerService);
  private purchaseOrderService = inject(PurchaseOrderService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  readonly currency$ = inject(CompanySettingsService).baseCurrency$;

  from: Date = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  to: Date = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0);

  loading = false;
  busy = false;
  proposal: Proposal | null = null;
  selected = new Set<string>(); // supplier ids
  private partners: Partner[] = [];

  async load(): Promise<void> {
    if (!this.from || !this.to || this.from > this.to) {
      this.notificationService.showError('Choose a valid period.');
      return;
    }
    this.loading = true;
    try {
      const [reservations, products, items, partners, orderedKeys] = await Promise.all([
        firstValueFrom(this.reservationService.getByDateRange(this.from, this.to)),
        firstValueFrom(this.productService.getAll()),
        firstValueFrom(this.itemService.getAll()),
        firstValueFrom(this.partnerService.getAll()),
        firstValueFrom(this.purchaseOrderService.orderedKeys()),
      ]);
      this.partners = partners;
      this.proposal = proposePurchaseOrders({ reservations, products, items, partners, orderedKeys });
      this.selected = new Set(this.proposal.suppliers.map((s) => s.supplierId));
    } catch (error: any) {
      console.error(error);
      this.notificationService.showError(error?.message ?? 'Could not load the reservations.');
    } finally {
      this.loading = false;
    }
  }

  toggle(supplierId: string, on: boolean): void {
    if (on) this.selected.add(supplierId);
    else this.selected.delete(supplierId);
  }

  toggleAll(on: boolean): void {
    this.selected = new Set(on ? (this.proposal?.suppliers ?? []).map((s) => s.supplierId) : []);
  }

  get allSelected(): boolean {
    return !!this.proposal?.suppliers.length && this.selected.size === this.proposal.suppliers.length;
  }

  get selectedTotal(): number {
    return round2(
      (this.proposal?.suppliers ?? []).filter((s) => this.selected.has(s.supplierId)).reduce((t, s) => t + s.total, 0),
    );
  }

  get lineCount(): number {
    return (this.proposal?.suppliers ?? []).reduce((n, s) => n + s.lines.length, 0);
  }

  async create(): Promise<void> {
    const chosen = (this.proposal?.suppliers ?? []).filter((s) => this.selected.has(s.supplierId));
    if (chosen.length === 0) return;
    this.busy = true;
    try {
      // Check again right before writing, in case someone ordered some of it meanwhile.
      const orderedKeys = await firstValueFrom(this.purchaseOrderService.orderedKeys());
      const fresh = chosen
        .map((s) => {
          const lines = s.lines.filter((l) => !l.key || !orderedKeys.has(l.key));
          return { ...s, lines, total: round2(lines.reduce((t, l) => t + l.total, 0)) };
        })
        .filter((s) => s.lines.length > 0);
      const ids = await this.purchaseOrderService.createDrafts(fresh, this.partners);
      this.notificationService.showSuccess(`${ids.length} draft purchase order${ids.length === 1 ? '' : 's'} created.`);
      this.router.navigate(['/purchase-orders']);
    } catch (error: any) {
      console.error(error);
      this.notificationService.showError(error?.message ?? 'Could not create the purchase orders.');
    } finally {
      this.busy = false;
    }
  }
}
