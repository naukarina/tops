import { BaseDocument } from '../../core/models/base-document.model';
import { CompanyExtensionConfig } from '../../core/models/company.model';
import { Product } from '../../features/products/models/product.model';
import { Reservation } from '../../features/reservations/models/reservation.model';

export const ATS_EXTENSION_KEY = 'ats';

/** companies/{id}.extensions.ats */
export interface AtsCompanyConfig extends CompanyExtensionConfig {
  partnerId?: string; // the SUPPLIER partner that represents ATS
}

/** A product of ATS that DMC products can be paired with (collection extAtsCatalog). */
export interface AtsCatalogProduct extends BaseDocument {
  code: string | null; // ATS product code (legacy productCode)
  name: string;
  isActive: boolean;
}

/** product.extensions.ats: only paired products can be sent to ATS. */
export interface AtsProductPairing {
  atsProductId: string;
  atsProductCode: string | null;
  atsProductName: string;
}

/** reservation.extensions.ats: written when the reservation is sent to ATS. */
export interface AtsReservationData extends AtsProductPairing {
  syncStatus: 'NOT_SENT' | 'SENT' | 'ACKNOWLEDGED' | 'FAILED';
  jobId: string | null; // ATS's id for the job, once sent
}

export function atsPairing(product: Pick<Product, 'extensions'> | null | undefined): AtsProductPairing | null {
  const pairing = product?.extensions?.[ATS_EXTENSION_KEY] as AtsProductPairing | undefined;
  return pairing?.atsProductId ? pairing : null;
}

export function atsReservationData(r: Pick<Reservation, 'extensions'>): AtsReservationData | null {
  return (r.extensions?.[ATS_EXTENSION_KEY] as AtsReservationData | undefined) ?? null;
}
