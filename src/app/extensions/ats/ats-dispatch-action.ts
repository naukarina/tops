import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { CompanyExtensionConfig } from '../../core/models/company.model';
import {
  DispatchActionHandler,
  DispatchEligibility,
} from '../../core/extension-points/extension.model';
import { PartnerService } from '../../features/partners/services/partner.service';
import { Product } from '../../features/products/models/product.model';
import { ProductService } from '../../features/products/services/product.service';
import {
  FulfillmentMode,
  Reservation,
  ReservationStatus,
} from '../../features/reservations/models/reservation.model';
import { ReservationService } from '../../features/reservations/services/reservation.service';
import {
  dispatchProblem,
  reassignProblem,
} from '../../features/reservations/utils/reservation-fulfillment.util';
import { ATS_EXTENSION_KEY, AtsCompanyConfig, AtsReservationData, atsPairing } from './ats.model';

/**
 * "Send to ATS" on the Dispatch page. Only reservations whose product is
 * paired with an ATS product can be sent, whatever their category.
 */
@Injectable({ providedIn: 'root' })
export class AtsDispatchAction implements DispatchActionHandler {
  private productService = inject(ProductService);
  private partnerService = inject(PartnerService);
  private reservationService = inject(ReservationService);

  readonly label = 'Send to ATS';
  readonly icon = 'local_shipping';

  private productCache = new Map<string, Promise<Product | null>>();

  supplierIds(config: CompanyExtensionConfig): string[] {
    const partnerId = (config as AtsCompanyConfig).partnerId;
    return partnerId ? [partnerId] : [];
  }

  async eligibility(r: Reservation, config: CompanyExtensionConfig): Promise<DispatchEligibility> {
    const partnerId = (config as AtsCompanyConfig).partnerId;
    if (!partnerId) {
      return { eligible: false, reason: 'ATS partner is not configured for this company' };
    }
    if (r.status === ReservationStatus.CANCELLED) {
      return { eligible: false, reason: 'Reservation is cancelled' };
    }
    if (r.fulfillment?.mode === FulfillmentMode.SUPPLIER && r.fulfillment.supplierId === partnerId) {
      return { eligible: false, reason: 'Already with ATS' };
    }
    const problem = dispatchProblem(r) ?? reassignProblem(r);
    if (problem) return { eligible: false, reason: problem };

    const product = r.productId ? await this.product(r.productId) : null;
    if (!atsPairing(product)) {
      return { eligible: false, reason: 'Product is not paired with an ATS product' };
    }
    return { eligible: true, reason: null };
  }

  async run(r: Reservation, config: CompanyExtensionConfig): Promise<string> {
    const { eligible, reason } = await this.eligibility(r, config);
    if (!eligible) throw new Error(reason ?? 'Cannot send to ATS');

    const partnerId = (config as AtsCompanyConfig).partnerId!;
    const partner = await firstValueFrom(this.partnerService.get(partnerId));
    const pairing = atsPairing(await this.product(r.productId!))!;

    const data: AtsReservationData = { ...pairing, syncStatus: 'NOT_SENT', jobId: null };
    await this.reservationService.assignFulfillment(
      r,
      FulfillmentMode.SUPPLIER,
      { id: partnerId, name: partner?.name ?? 'ATS' },
      { key: ATS_EXTENSION_KEY, data },
    );
    // TODO: the ATS bridge (outbox + Cloud Function) picks up NOT_SENT jobs and sends them.
    return `Sent to ${partner?.name ?? 'ATS'}.`;
  }

  private product(id: string): Promise<Product | null> {
    let cached = this.productCache.get(id);
    if (!cached) {
      cached = firstValueFrom(this.productService.get(id)).then((p) => p ?? null);
      this.productCache.set(id, cached);
      // Keep pairings fresh: forget after a minute.
      setTimeout(() => this.productCache.delete(id), 60_000);
    }
    return cached;
  }
}
