// Builds the partner-facing pricelist of b2bGetPricelistProxy (documented in docs/b2b-api.md).
// Only what a partner may see: names, categories and the prices on their own pricelists.
// Never costs, commissions, suppliers or the default product prices.
import { B2B_API_VERSION } from './b2b-response';

const HIDDEN_STATUSES = ['INACTIVE', 'ARCHIVED', 'DELETED'];

export const isVisibleDoc = (d: { documentStatus?: string }) => !HIDDEN_STATUSES.includes(d.documentStatus ?? '');

/** 'YYYY-MM-DD' in Mauritius time (UTC+4), where the dates are entered. */
export function mauritiusDate(v: any): string | null {
  const d: Date | null = v?.toDate ? v.toDate() : v instanceof Date ? v : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 4 * 3600_000).toISOString().slice(0, 10);
}

export interface PricelistItem {
  productId: string;
  name: string;
  category: string | null;
  unitType: string | null;
  transferType: string | null;
  vehicleCategory: string | null;
  price: number;
}

/**
 * `pricelists` and `products` are Firestore document data (with `id`). Periods that have
 * ended are left out, items whose product is gone or hidden too. `today` is 'YYYY-MM-DD'.
 */
export function toPricelistResponse(
  tourOperatorId: string,
  pricelists: any[],
  products: Map<string, any>,
  today: string,
) {
  return {
    version: B2B_API_VERSION,
    tourOperatorId,
    pricelists: pricelists
      .filter(isVisibleDoc)
      .map((pl) => ({
        id: pl.id as string,
        name: pl.name as string,
        currency: (pl.currencyName ?? null) as string | null,
        periods: (pl.periods ?? [])
          .map((per: any) => ({
            validFrom: mauritiusDate(per.validityFrom),
            validTo: mauritiusDate(per.validityTo),
            items: (per.pricelistProducts ?? [])
              .map((pp: any): PricelistItem | null => {
                const product = products.get(pp.baseProductId);
                if (!product || !isVisibleDoc(product) || typeof pp.price !== 'number') return null;
                return {
                  productId: pp.baseProductId,
                  name: pp.displayName || product.name,
                  category: product.productCategory ?? null,
                  unitType: product.unitType ?? null,
                  transferType: product.transferType ?? null,
                  vehicleCategory: product.vehicleCategoryName ?? null,
                  price: pp.price,
                };
              })
              .filter((i: PricelistItem | null): i is PricelistItem => i !== null)
              .sort((a: PricelistItem, b: PricelistItem) => a.name.localeCompare(b.name)),
          }))
          .filter((per: any) => per.validFrom && per.validTo && per.validTo >= today)
          .sort((a: any, b: any) => a.validFrom.localeCompare(b.validFrom)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
