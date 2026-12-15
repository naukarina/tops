import { timingSafeEqual } from 'node:crypto';
import type { Firestore, DocumentData } from 'firebase-admin/firestore';

/**
 * Read-only partner lists for outside systems (the Kreola hotel API syncs its
 * hotels and merchants from them every night). Same response shape as the old
 * kreola-tops endpoints apiGetHotels / apiGetTourOperators:
 *   { message: 'Success!', data: [...] }
 *
 * Access: GET ?company=<companyId>&key=<key>. The key is stored per company at
 * companies/{companyId}/private/partnerApi { key }, which no client can read
 * (Firestore rules have no match for it).
 */

export interface HotelListItem {
  hotelId: string;
  name: string;
  address: string;
  city: string;
  /** Kreola zone ("North 5", "Reunion"), else the TOPS region as a label ("South East"). */
  region: string;
  stars: number;
}

/** Fields of kreola-api's TopsMerchant; it uses tourOperatorId, name, currency, deactivated and dmc. */
export interface TourOperatorListItem {
  tourOperatorId: string;
  name: string;
  currency: string;
  deactivated: boolean;
  dmc: string;
  paymentType: string;
  remarks: string;
  tourOperatorCode: number | null;
  lastModified: string;
}

export class PartnerApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const REGION_LABELS: Record<string, string> = {
  NORTH: 'North', EAST: 'East', SOUTH: 'South', WEST: 'West', CENTRAL: 'Centre',
  SOUTH_EAST: 'South East', SOUTH_WEST: 'South West', NORTH_EAST: 'North East', NORTH_WEST: 'North West',
};

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const isDeleted = (p: DocumentData) => p.documentStatus === 'DELETED';

/**
 * Partners imported from Kreola's own partner list that have no hotel or tour operator
 * behind them (billing-only records): the old API never listed them, so neither do we.
 */
function isKreolaPartnerOnly(p: DocumentData, kind: 'hotel' | 'tourOperator'): boolean {
  const k = p.extensions?.kreola;
  if (!k) return false; // created in TOPS
  return kind === 'hotel' ? !k.hotelId : !('tourOperatorCode' in k);
}

/** 'YYYY-MM-DD HH:mm:ss' in Mauritius time, like the old API. */
function mauritiusTime(v: any): string {
  const d: Date | null = v?.toDate ? v.toDate() : v instanceof Date ? v : null;
  if (!d) return '';
  return new Date(d.getTime() + 4 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
}

/** Checks the company's key; returns the company document data. */
export async function checkAccess(db: Firestore, companyId: unknown, key: unknown): Promise<DocumentData> {
  if (typeof companyId !== 'string' || !companyId || typeof key !== 'string' || !key) {
    throw new PartnerApiError(401, 'company and key are required');
  }
  const [company, secret] = await Promise.all([
    db.collection('companies').doc(companyId).get(),
    db.collection('companies').doc(companyId).collection('private').doc('partnerApi').get(),
  ]);
  const expected = secret.get('key');
  const ok =
    company.exists &&
    typeof expected === 'string' &&
    expected.length > 0 &&
    expected.length === key.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(key));
  if (!ok) throw new PartnerApiError(403, 'Not allowed');
  return company.data()!;
}

async function partnersOfType(db: Firestore, companyId: string, type: string) {
  const snap = await db.collection('partners').where('companyId', '==', companyId).where('type', '==', type).get();
  return snap.docs.filter((d) => !isDeleted(d.data()));
}

/** Active hotels (a hotel left out is marked inactive by the Kreola sync). */
export async function listHotels(db: Firestore, companyId: string): Promise<HotelListItem[]> {
  const docs = await partnersOfType(db, companyId, 'HOTEL');
  return docs
    .filter((d) => d.get('isActive') !== false && !isKreolaPartnerOnly(d.data(), 'hotel'))
    .map((d) => {
      const p = d.data();
      const zone = text(p.hotelInfo?.zone).trim();
      return {
        hotelId: d.id,
        name: text(p.name),
        address: text(p.contactInfo?.address),
        city: text(p.contactInfo?.town),
        region: zone || REGION_LABELS[p.hotelInfo?.region] || '',
        stars: Number(p.hotelInfo?.starRating) || 0,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** All tour operators, deactivated ones flagged (the Kreola sync updates their merchant). */
export async function listTourOperators(db: Firestore, companyId: string, company: DocumentData): Promise<TourOperatorListItem[]> {
  const docs = await partnersOfType(db, companyId, 'TOUR_OPERATOR');
  const dmc = text(company.name);
  return docs
    .filter((d) => !isKreolaPartnerOnly(d.data(), 'tourOperator'))
    .map((d) => {
      const p = d.data();
      const k = p.extensions?.kreola ?? {};
      return {
        tourOperatorId: d.id,
        name: text(p.name),
        currency: text(p.currencyName),
        deactivated: p.isActive === false,
        dmc,
        paymentType: text(k.paymentType),
        remarks: text(p.remarks),
        tourOperatorCode: typeof k.tourOperatorCode === 'number' ? k.tourOperatorCode : null,
        lastModified: mauritiusTime(p.updatedAt),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
