import { BaseDocument } from 'src/app/core/models/base-document.model';
import { CurrencyName } from './currency.model';

export enum CompanyType {
  PLANNING = 'PLANNING',
  DMC = 'DMC',
}

/**
 * When a reservation change needs the supplier's confirmation instead of
 * taking effect immediately.
 */
export interface ReservationConfirmationPolicy {
  lateChangeWindowHours: number; // changes this close to the service need confirmation (0 = never)
  autoAcceptRoles?: string[]; // roles whose late changes are applied directly, e.g. ['salesrep']
}

export const DEFAULT_RESERVATION_CONFIRMATION_POLICY: ReservationConfirmationPolicy = {
  lateChangeWindowHours: 48,
  autoAcceptRoles: [],
};

/** Per-company settings of one extension; `enabled` switches it on for that company. */
export interface CompanyExtensionConfig {
  enabled: boolean;
  [setting: string]: unknown;
}

export interface Company extends Omit<BaseDocument, 'extensions'> {
  // Currency of all internal amounts (product prices, item costs, reports).
  // Exchange rates are expressed against it. Unset = MUR (DEFAULT_BASE_CURRENCY).
  baseCurrency?: CurrencyName;
  // Which optional extensions this company has, by extension key (e.g. { ats: { enabled: true, partnerId } }).
  extensions?: Record<string, CompanyExtensionConfig>;
  reservationConfirmation?: ReservationConfirmationPolicy;
  // Sales-rep module: which tour operator's pricelists price sales-rep bookings.
  salesReps?: { pricingTourOperatorId: string | null };
  // Own texts for guest letters, per kind and language (see sales-reps/utils/letters.util.ts).
  letterTexts?: Partial<Record<'arrival' | 'departure', Partial<Record<string, string>>>>;
  // Printed on invoices and vouchers.
  letterhead?: {
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    vatNumber?: string | null;
    registrationNumber?: string | null; // e.g. BRN
    invoiceFooter?: string | null; // conditions, bank details
  };
  name: string;
  type: CompanyType;
  subDmcs?: string[];
  accessType?: 'FULL' | 'RESTRICTED'; // Access type for DMC
  planningCompanyId?: string; // Reference to the planning company if type is DMC
  vat?: number;
}
