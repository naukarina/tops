// "From" prices for the B2B hotel list (b2bGetFromPricesProxy, docs/b2b-api.md): the cheapest
// offer per hotel market for the searched dates and rooms. Kreola prices one hotel per call, so
// the function makes one availability call per hotel; these helpers keep that load in check.
import { B2B_API_VERSION, toPricesResponse } from './b2b-response';

export type FromPriceStatus = 'available' | 'unavailable' | 'error';

export interface MarketFromPrice {
  marketId: number | null;
  country: string | null;
  currency: string | null;
  price: number; // whole stay, all rooms
  pricePerNight: number; // price / nights, rounded up
  mealPlans: string[]; // of the cheapest offers
  isDiscounted: boolean; // a promotion is part of it
}

export interface HotelFromPrice {
  externalHotelId: string;
  status: FromPriceStatus;
  markets: MarketFromPrice[];
}

/** Nights between two 'YYYY-MM-DD' dates, or null when they are not valid dates. */
export function nightsBetween(startDate: unknown, endDate: unknown): number | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (typeof startDate !== 'string' || typeof endDate !== 'string') return null;
  if (!iso.test(startDate) || !iso.test(endDate)) return null;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.round((end - start) / 86_400_000);
}

/**
 * The cheapest price per market: for every room asked for, its cheapest offer, added up.
 * A market where one of the rooms has no offer is left out.
 */
export function cheapestPerMarket(
  prices: ReturnType<typeof toPricesResponse>,
  roomCandidateIds: number[],
  nights: number,
): MarketFromPrice[] {
  const result: MarketFromPrice[] = [];
  for (const market of prices.markets) {
    const chosen = roomCandidateIds.map((id) =>
      market.offers
        .filter((o) => o.roomCandidateId === id)
        .reduce<(typeof market.offers)[number] | null>((min, o) => (!min || o.price < min.price ? o : min), null),
    );
    if (chosen.length === 0 || chosen.some((o) => !o)) continue;
    const price = chosen.reduce((sum, o) => sum + o!.price, 0);
    result.push({
      marketId: market.marketId,
      country: market.country,
      currency: market.currency,
      price,
      pricePerNight: Math.ceil(price / nights),
      mealPlans: [...new Set(chosen.map((o) => o!.mealPlan))],
      isDiscounted: chosen.some((o) => o!.isDiscounted),
    });
  }
  return result;
}

export function toFromPricesResponse(
  search: { startDate: string; endDate: string; nights: number },
  hotels: HotelFromPrice[],
) {
  return { version: B2B_API_VERSION, ...search, hotels };
}

/** Runs at most `max` tasks at a time; the others wait their turn. */
export function createLimiter(max: number) {
  let running = 0;
  const queue: (() => void)[] = [];
  return async function limit<T>(task: () => Promise<T>): Promise<T> {
    if (running >= max) await new Promise<void>((resolve) => queue.push(resolve));
    running++;
    try {
      return await task();
    } finally {
      running--;
      queue.shift()?.();
    }
  };
}

/** A small in-memory cache with an expiry; the oldest entries go first when it is full. */
export class TtlCache<V> {
  private entries = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private ttlMs: number,
    private maxEntries: number,
    private now: () => number = Date.now,
  ) {}

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value!);
    }
  }
}
