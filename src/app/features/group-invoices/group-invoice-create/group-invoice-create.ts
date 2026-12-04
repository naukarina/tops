import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { combineLatest, firstValueFrom } from 'rxjs';
import { map, shareReplay } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';

import { CurrencyName } from '../../../core/models/currency.model';
import { NotificationService } from '../../../core/services/notification.service';
import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import { Partner } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { SalesOrder } from '../../sales-orders/models/sales-order.model';
import { SalesOrderService } from '../../sales-orders/services/sales-order.service';
import { GROUPING_LABELS, GroupInvoiceGrouping, round2 } from '../models/group-invoice.model';
import { GroupInvoiceService } from '../services/group-invoice.service';
import {
  Grouping,
  OrderGroup,
  RateTable,
  candidateOrders,
  crossRate,
  groupOrders,
  orderDue,
} from '../utils/group-invoice.util';

/** A partner that has finalized orders waiting for a grouped invoice. */
interface PartnerOption {
  id: string;
  name: string;
  partner: Partner;
}

/**
 * Makes grouped invoices for one partner: its finalized orders that are not
 * invoiced yet, split per month or per file (or picked by hand), converted
 * into the chosen currency. Creates one draft per group.
 */
@Component({
  selector: 'app-group-invoice-create',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    SearchableSelectComponent,
  ],
  templateUrl: './group-invoice-create.html',
  styleUrls: ['./group-invoice-create.scss'],
})
export class GroupInvoiceCreateComponent {
  private service = inject(GroupInvoiceService);
  private salesOrderService = inject(SalesOrderService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);

  readonly currencies = Object.values(CurrencyName);
  readonly groupingLabels = GROUPING_LABELS;
  readonly groupings = [GroupInvoiceGrouping.MONTH, GroupInvoiceGrouping.FILE, GroupInvoiceGrouping.MANUAL];

  private orders: SalesOrder[] = [];
  private rates: RateTable = new Map();

  partnerId: string | null = inject(ActivatedRoute).snapshot.queryParamMap.get('partner');
  partner: Partner | null = null;
  grouping = GroupInvoiceGrouping.MONTH;
  currencyName: CurrencyName = CurrencyName.EUR;

  candidates: SalesOrder[] = [];
  result: Grouping = { groups: [], skipped: [] };
  selectedGroups = new Set<string>();
  selectedOrders = new Set<string>(); // MANUAL
  busy = false;
  ratesError: string | null = null;

  /** Partners with orders to invoice, with how many. */
  partners$ = combineLatest([inject(PartnerService).getAll(), this.salesOrderService.getAll()]).pipe(
    map(([partners, orders]) => {
      this.orders = orders;
      const options: PartnerOption[] = [];
      for (const p of partners) {
        const n = candidateOrders(orders, p.id).length;
        if (n) options.push({ id: p.id, name: `${p.name} (${n})`, partner: p });
      }
      options.sort((a, b) => a.name.localeCompare(b.name));
      // Coming from a link with ?partner=…, or after the orders changed: refresh.
      if (this.partnerId) this.selectPartner(this.partnerId, options);
      return options;
    }),
    // The page and the partner select share one subscription.
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  constructor() {
    this.service
      .rates()
      .then((r) => (this.rates = r))
      .catch((e) => (this.ratesError = e?.message ?? 'Could not load the exchange rates.'));
  }

  selectPartner(id: string | null, options: PartnerOption[]): void {
    const changed = id !== this.partner?.id;
    this.partnerId = id;
    this.partner = options.find((o) => o.id === id)?.partner ?? null;
    if (changed && this.partner) this.currencyName = this.partner.currencyName ?? this.currencyName;
    this.regroup(changed);
  }

  regroup(resetSelection = true): void {
    this.candidates = this.partner ? candidateOrders(this.orders, this.partner.id) : [];
    this.result =
      this.grouping === GroupInvoiceGrouping.MANUAL
        ? groupOrders(this.candidates.filter((o) => this.selectedOrders.has(o.id)), this.grouping)
        : groupOrders(this.candidates, this.grouping);
    if (resetSelection) {
      this.selectedGroups = new Set(this.result.groups.map((g) => g.key));
      if (this.grouping === GroupInvoiceGrouping.MANUAL && this.selectedOrders.size === 0) {
        // Start with nothing picked in manual mode.
        this.selectedGroups = new Set(['manual']);
      }
    }
    // Drop selections of orders that are gone.
    const ids = new Set(this.candidates.map((o) => o.id));
    this.selectedOrders = new Set([...this.selectedOrders].filter((id) => ids.has(id)));
  }

  setGrouping(g: GroupInvoiceGrouping): void {
    this.grouping = g;
    this.regroup();
  }

  toggleGroup(key: string, on: boolean): void {
    if (on) this.selectedGroups.add(key);
    else this.selectedGroups.delete(key);
  }

  toggleOrder(id: string, on: boolean): void {
    if (on) this.selectedOrders.add(id);
    else this.selectedOrders.delete(id);
    this.regroup(false);
    this.selectedGroups = new Set(['manual']);
  }

  // --- Amounts in the invoice currency ---

  converted(o: SalesOrder): number | null {
    try {
      return round2(orderDue(o) * crossRate(o.currencyName, this.currencyName, this.rates));
    } catch {
      return null;
    }
  }

  groupTotal(g: OrderGroup): number | null {
    let sum = 0;
    for (const o of g.orders) {
      const c = this.converted(o);
      if (c == null) return null;
      sum += c;
    }
    return round2(sum);
  }

  hasOtherCurrency(g: OrderGroup): boolean {
    return g.orders.some((o) => o.currencyName !== this.currencyName);
  }

  get chosenGroups(): OrderGroup[] {
    return this.result.groups.filter((g) => this.selectedGroups.has(g.key) && g.orders.length);
  }

  get chosenTotal(): number | null {
    let sum = 0;
    for (const g of this.chosenGroups) {
      const t = this.groupTotal(g);
      if (t == null) return null;
      sum += t;
    }
    return round2(sum);
  }

  async create(): Promise<void> {
    const groups = this.chosenGroups;
    if (!this.partner || !groups.length) return;
    if (this.chosenTotal == null) {
      this.notificationService.showError(`An exchange rate is missing for ${this.currencyName}. Add it under Currencies first.`);
      return;
    }
    this.busy = true;
    try {
      // Re-read the orders so none is grouped twice.
      const fresh = await firstValueFrom(this.salesOrderService.getAll());
      const freshById = new Map(fresh.map((o) => [o.id, o]));
      const latest = groups.map((g) => ({ ...g, orders: g.orders.map((o) => freshById.get(o.id) ?? o) }));
      const ids = await this.service.createDrafts(this.partner, latest, this.grouping, this.currencyName);
      this.notificationService.showSuccess(`${ids.length} draft invoice${ids.length === 1 ? '' : 's'} created.`);
      if (ids.length === 1) this.router.navigate(['/accounting/group-invoices', ids[0]]);
      else this.router.navigate(['/accounting/group-invoices']);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Could not create the invoices.');
    } finally {
      this.busy = false;
    }
  }
}
