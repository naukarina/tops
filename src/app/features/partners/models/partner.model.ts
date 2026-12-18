import { BaseDocument } from 'src/app/core/models/base-document.model';
import { CurrencyName } from '../../../core/models/currency.model';
import { Region } from '../../../core/models/location.model';

export enum PartnerType {
  HOTEL = 'HOTEL',
  TOUR_OPERATOR = 'TOUR_OPERATOR',
  SUPPLIER = 'SUPPLIER',
  SALES_REP = 'SALES_REP',
}

/** The golf programme PDF of a hotel, stored in Firebase Storage. */
export interface HotelGolfPdf {
  path: string; // hotels/{companyId}/{hotelId}/...
  name: string; // the file name as uploaded
  size: number; // bytes
  uploadedAt: Date | { toDate(): Date }; // a Timestamp once stored
}

/** Descriptive content of a HOTEL partner. The three texts are HTML from the rich text editor. */
export interface HotelDetails {
  description: string;
  cancellationPolicy: string;
  checkInOutPolicy: string;
  isGolfHotel: boolean;
  // Only shown and used for golf hotels
  golfIncluded: string[];
  golfExcluded: string[];
  golfPdf: HotelGolfPdf | null;
}

export interface Partner extends BaseDocument {
  name: string;
  type: PartnerType;
  contactInfo?: {
    email?: string;
    tel?: string;
    tel2?: string;
    address?: string;
    zip?: string;
    town?: string;
    country?: string;
  };
  contractCountries?: string[]; // List of country codes where the partner has contracts
  taxinfo?: {
    brn?: string;
    isVatRegistered: boolean;
    vatNumber?: string;
  };
  currencyName: CurrencyName;
  remarks?: string;
  hotelInfo?: {
    starRating?: number;
    region?: Region;
    // Finer area used by the Kreola hotel API and its destination search, e.g. "North 5", "Reunion".
    zone?: string | null;
  };
  // Own top-level field: the partner screen saves hotelInfo as a whole and must not wipe these.
  hotelDetails?: HotelDetails | null;
  isActive: boolean;
  companyId: string; // Assigned automatically based on the user creating the partner
  subDmc?: string;
  apiCode?: string;
  // SUPPLIER that plans transfers for us (e.g. ATS): offered on the dispatch page.
  plansTransfers?: boolean;
  // HOTEL: the sales rep who looks after guests at this hotel.
  salesRepUserId?: string | null;
  salesRepName?: string | null;
}
