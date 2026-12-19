// The response formats of b2bGetHotelsProxy and b2bGetPricesProxy. Outside code depends on them:
// see docs/b2b-api.md. Adding a field is fine; renaming or removing one needs a new version.
// Kreola's own format stays on this side, so a change there is absorbed here.
import { parseOffers } from './offer-parser';

export const B2B_API_VERSION = 1;

export interface B2bMarket {
  id: number;
  country: string;
  currency: string;
}

export interface B2bFile {
  name: string;
  size: number; // bytes
  url: string;
}

export interface B2bPhoto {
  name: string;
  url: string;
}

/** What TOPS knows about a hotel (partners/{id}.hotelDetails and hotelInfo). Texts are HTML. */
export interface B2bHotelContent {
  starRating: number | null;
  region: string | null;
  description: string | null;
  cancellationPolicy: string | null;
  checkInOutPolicy: string | null;
  isGolfHotel: boolean;
  // Empty / null unless it is a golf hotel
  golfIncluded: string[];
  golfExcluded: string[];
  golfPdf: B2bFile | null;
  factsheetPdf: B2bFile | null;
  photos: B2bPhoto[]; // in display order, the first is the main photo
}

export interface B2bHotel extends B2bHotelContent {
  externalHotelId: string;
  name: string;
  markets: B2bMarket[];
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const textList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [];

export const NO_HOTEL_CONTENT: B2bHotelContent = {
  starRating: null,
  region: null,
  description: null,
  cancellationPolicy: null,
  checkInOutPolicy: null,
  isGolfHotel: false,
  golfIncluded: [],
  golfExcluded: [],
  golfPdf: null,
  factsheetPdf: null,
  photos: [],
};

/** `partner` is the hotel's partner document data; `files` the download links of its files. */
export function toHotelContent(
  partner: any,
  files: Pick<B2bHotelContent, 'golfPdf' | 'factsheetPdf' | 'photos'>,
): B2bHotelContent {
  const d = partner?.hotelDetails ?? {};
  const isGolfHotel = d.isGolfHotel === true;
  return {
    starRating: typeof partner?.hotelInfo?.starRating === 'number' ? partner.hotelInfo.starRating : null,
    region: text(partner?.hotelInfo?.region),
    description: text(d.description),
    cancellationPolicy: text(d.cancellationPolicy),
    checkInOutPolicy: text(d.checkInOutPolicy),
    isGolfHotel,
    golfIncluded: isGolfHotel ? textList(d.golfIncluded) : [],
    golfExcluded: isGolfHotel ? textList(d.golfExcluded) : [],
    golfPdf: isGolfHotel ? files.golfPdf : null,
    factsheetPdf: files.factsheetPdf,
    photos: files.photos,
  };
}

export interface B2bNight {
  date: string;
  originalRoomPrice: number;
  roomPrice: number;
  roomFormula: string | null;
  mealPlanName: string | null;
  mealPrice: number;
  mandatoryMeals: { name: string; price: number }[];
  total: number;
}

export interface B2bOffer {
  roomCandidateId: number;
  roomId: number | string;
  roomName: string;
  mealPlan: string;
  isDiscounted: boolean;
  promotion: string | null;
  promotionType: string | null;
  description: string | null;
  discount: number | null;
  discountText: string | null;
  price: number;
  breakdown: B2bNight[];
}

export function toHotelsResponse(
  countries: string[],
  hotels: any[],
  content: Map<string, B2bHotelContent> = new Map(),
) {
  return {
    version: B2B_API_VERSION,
    countries,
    hotels: hotels.map(
      (h): B2bHotel => ({
        externalHotelId: String(h.externalHotelId),
        name: h.name,
        ...(content.get(String(h.externalHotelId)) ?? NO_HOTEL_CONTENT),
        // Each market prices the hotel for one country, in its own currency
        markets: (h.hotelMarkets ?? [])
          .filter((m: any) => m.active !== false)
          .map((m: any) => ({ id: m.id, country: m.country, currency: m.currency })),
      }),
    ),
  };
}

function toOffer(o: any): B2bOffer {
  return {
    roomCandidateId: o.roomCandidateId,
    roomId: o.roomId,
    roomName: o.roomName,
    mealPlan: o.mealPlan,
    isDiscounted: o.isDiscounted,
    promotion: o.isDiscounted ? o.promotion : null,
    promotionType: o.promotionType ?? null,
    description: o.description ?? null,
    discount: o.discount ?? null,
    discountText: o.discountText ?? null,
    price: o.price,
    breakdown: o.breakdown.map((n: any) => ({ ...n, roomFormula: n.roomFormula ?? null })),
  };
}

/** `raw` is the /erp/availability response: one entry per hotel market. */
export function toPricesResponse(
  search: { externalHotelId: string; startDate: string; endDate: string },
  markets: B2bMarket[],
  raw: any[],
) {
  return {
    version: B2B_API_VERSION,
    externalHotelId: String(search.externalHotelId),
    startDate: search.startDate,
    endDate: search.endDate,
    markets: (raw ?? []).map((entry) => {
      const market = markets.find((m) => m.id === entry.hotelMarketId);
      return {
        marketId: (entry.hotelMarketId ?? null) as number | null,
        country: market?.country ?? null,
        currency: (market?.currency ?? entry.currency ?? null) as string | null,
        offers: parseOffers([entry]).map(toOffer),
      };
    }),
  };
}
