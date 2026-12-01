import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Observable, combineLatest } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { MatTooltipModule } from '@angular/material/tooltip';

import {
  ActiveDispatchAction,
  ExtensionService,
} from '../../../core/extension-points/extension.service';

import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { HasAccessDirective } from '../../../shared/directives/has-access.directive';
import { NotificationService } from '../../../core/services/notification.service';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { FulfillmentMode, RESERVATION_TYPE_LABELS, Reservation } from '../models/reservation.model';
import { ReservationService } from '../services/reservation.service';
import { serviceStart } from '../utils/reservation-change.util';
import { dispatchProblem } from '../utils/reservation-fulfillment.util';

/** Feature key for routing, menu and permissions ('readonly' to view, 'user' to dispatch). */
export const RESERVATION_DISPATCH_FEATURE = 'reservation-dispatch';

/** An extension's action for one row, e.g. "Send to ATS". */
interface RowAction {
  action: ActiveDispatchAction;
  eligible: boolean;
  reason: string | null;
}

interface DispatchRow {
  reservation: Reservation;
  typeLabel: string;
  start: Date | null;
  problem: string | null;
  extensionActions: RowAction[];
}

@Component({
  selector: 'app-reservation-dispatch',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    MatTooltipModule,
    ListPageComponent,
    HasAccessDirective,
  ],
  templateUrl: './reservation-dispatch.html',
  styleUrls: ['./reservation-dispatch.scss'],
})
export class ReservationDispatchComponent {
  private reservationService = inject(ReservationService);
  private partnerService = inject(PartnerService);
  private notificationService = inject(NotificationService);
  private extensionService = inject(ExtensionService);

  readonly feature = RESERVATION_DISPATCH_FEATURE;

  busy = new Set<string>();
  /** Supplier chosen per reservation id. */
  selectedSupplier: Record<string, string> = {};

  /**
   * Suppliers offered for transfers: those flagged `plansTransfers`, or every
   * active supplier when none is flagged yet.
   */
  suppliers$: Observable<Partner[]> = this.partnerService.getAll().pipe(
    map((partners) => {
      const suppliers = partners
        .filter((p) => p.type === PartnerType.SUPPLIER && p.isActive !== false)
        .sort((a, b) => a.name.localeCompare(b.name));
      const planners = suppliers.filter((p) => p.plansTransfers);
      return planners.length > 0 ? planners : suppliers;
    }),
  );

  // Earliest service first. Suppliers handled by an extension (e.g. ATS) are
  // only reachable through that extension's action, not by manual assignment.
  vm$ = combineLatest([
    this.reservationService.getUnassigned(),
    this.suppliers$,
    this.extensionService.dispatchActions$,
  ]).pipe(
    switchMap(async ([reservations, allSuppliers, actions]) => {
      const handled = new Set(actions.flatMap((a) => a.handler.supplierIds(a.config)));
      const suppliers = allSuppliers.filter((s) => !handled.has(s.id));
      const rows = (await Promise.all(reservations.map((r) => this.toRow(r, actions)))).sort(
        (a, b) => (a.start?.getTime() ?? Infinity) - (b.start?.getTime() ?? Infinity),
      );
      // With exactly one planning supplier, preselect it.
      if (suppliers.length === 1) {
        for (const row of rows) {
          this.selectedSupplier[row.reservation.id] ??= suppliers[0].id;
        }
      }
      return { rows, suppliers };
    }),
  );

  async planOurselves(row: DispatchRow): Promise<void> {
    await this.assign(row, FulfillmentMode.SELF, null, 'Sent to own planning.');
  }

  async sendToSupplier(row: DispatchRow, suppliers: Partner[]): Promise<void> {
    const supplier = suppliers.find((s) => s.id === this.selectedSupplier[row.reservation.id]);
    if (!supplier) {
      this.notificationService.showError('Choose a supplier first.');
      return;
    }
    await this.assign(
      row,
      FulfillmentMode.SUPPLIER,
      { id: supplier.id, name: supplier.name },
      `Sent to ${supplier.name}.`,
    );
  }

  async runExtension(row: DispatchRow, rowAction: RowAction): Promise<void> {
    const id = row.reservation.id;
    this.busy.add(id);
    try {
      const message = await rowAction.action.handler.run(row.reservation, rowAction.action.config);
      this.notificationService.showSuccess(message);
    } catch (error: any) {
      console.error('Error running dispatch action:', error);
      this.notificationService.showError(error?.message || 'The action failed.');
    } finally {
      this.busy.delete(id);
    }
  }

  private async assign(
    row: DispatchRow,
    mode: FulfillmentMode,
    supplier: { id: string; name: string } | null,
    success: string,
  ): Promise<void> {
    const id = row.reservation.id;
    this.busy.add(id);
    try {
      await this.reservationService.assignFulfillment(row.reservation, mode, supplier);
      this.notificationService.showSuccess(success);
    } catch (error: any) {
      console.error('Error dispatching reservation:', error);
      this.notificationService.showError(error?.message || 'Failed to dispatch the reservation.');
    } finally {
      this.busy.delete(id);
    }
  }

  private async toRow(r: Reservation, actions: ActiveDispatchAction[]): Promise<DispatchRow> {
    const extensionActions = await Promise.all(
      actions.map(async (action) => {
        try {
          const { eligible, reason } = await action.handler.eligibility(r, action.config);
          return { action, eligible, reason };
        } catch (error: any) {
          return { action, eligible: false, reason: error?.message ?? 'Unavailable' };
        }
      }),
    );
    return {
      reservation: r,
      typeLabel: RESERVATION_TYPE_LABELS[r.type] ?? r.type,
      start: serviceStart(r),
      problem: dispatchProblem(r),
      extensionActions,
    };
  }
}
