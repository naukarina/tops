import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { GuestService } from '../../guests/services/guest.service';
import { PartnerService } from '../../partners/services/partner.service';
import { ReservationService } from '../../reservations/services/reservation.service';
import { SalesOrder } from '../models/sales-order.model';
import {
  PDF_KIND_LABELS,
  SalesOrderPdfData,
  SalesOrderPdfKind,
  buildSalesOrderPdf,
  pdfFileName,
  reservationsFor,
} from '../pdf/sales-order-pdf';

/** Downloads the proforma or the vouchers of a sales order as a PDF. */
@Injectable({ providedIn: 'root' })
export class SalesOrderPdfService {
  private reservationService = inject(ReservationService);
  private guestService = inject(GuestService);
  private partnerService = inject(PartnerService);
  private companySettings = inject(CompanySettingsService);

  /** Throws with a message for the user when there is nothing to print. */
  async download(order: SalesOrder, kind: SalesOrderPdfKind): Promise<void> {
    const [reservations, company, guest, partner, jspdf, autoTable] = await Promise.all([
      firstValueFrom(this.reservationService.getBySalesOrder(order.id)),
      firstValueFrom(this.companySettings.company$),
      order.guestId ? firstValueFrom(this.guestService.get(order.guestId)).catch(() => null) : null,
      kind === 'proforma' && order.partnerId
        ? firstValueFrom(this.partnerService.get(order.partnerId)).catch(() => null)
        : null,
      // Loaded only when a PDF is made, to keep the app bundle small.
      import('jspdf'),
      import('jspdf-autotable'),
    ]);

    const data: SalesOrderPdfData = {
      order,
      reservations: reservations ?? [],
      company: company ?? null,
      guest: guest ?? null,
      partner: partner ?? null,
      today: new Date(),
    };
    if (reservationsFor(kind, data).length === 0) {
      throw new Error(
        kind === 'proforma'
          ? 'This sales order has no reservations.'
          : `This sales order has nothing for ${PDF_KIND_LABELS[kind].toLowerCase()}.`,
      );
    }
    const doc = buildSalesOrderPdf(kind, data, { jsPDF: jspdf.jsPDF, autoTable: autoTable.default });
    doc.save(pdfFileName(kind, order));
  }
}
