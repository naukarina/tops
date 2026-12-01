import { TransferType } from '../../items/models/item.model';
import { Partner } from '../../partners/models/partner.model';
import { Product } from '../../products/models/product.model';
import { Reservation, ReservationType } from '../../reservations/models/reservation.model';

/**
 * Grouping and trip suggestions for the planning board.
 *
 * Groups (what planners naturally plan together):
 * - arrivals:            by flight (number + time)
 * - departures:          by pickup region + 30-minute pickup slot
 * - inter-hotel/shuttle: by pickup region + 30-minute slot
 * - excursions:          by product
 *
 * Suggestions (draft trips, saved only after review):
 * - private transfers get a trip of their own;
 * - shared ones of a group are split by destination region (arrivals) and
 *   packed in time order into trips of at most `seatsPerTrip` guests.
 */

export const UNKNOWN_REGION = 'Unknown region';
const SLOT_MINUTES = 30;

export interface PlanningContext {
  hotelRegions: Map<string, string>; // hotel name (lower case) -> region
  products: Map<string, Product>; // product id -> product
}

export function buildPlanningContext(partners: Partner[], products: Product[]): PlanningContext {
  const hotelRegions = new Map<string, string>();
  for (const p of partners) {
    const region = p.hotelInfo?.region;
    if (p.name && region) hotelRegions.set(p.name.trim().toLowerCase(), formatRegion(region));
  }
  return { hotelRegions, products: new Map(products.map((p) => [p.id, p])) };
}

function formatRegion(region: string): string {
  return region
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function regionOf(location: string | null | undefined, ctx: PlanningContext): string {
  if (!location) return UNKNOWN_REGION;
  if (location.toUpperCase() === 'AIRPORT') return 'Airport';
  return ctx.hotelRegions.get(location.trim().toLowerCase()) ?? UNKNOWN_REGION;
}

/** Where the guest is picked up: the hotel for departures, the airport for arrivals. */
export function pickupRegion(r: Reservation, ctx: PlanningContext): string {
  return regionOf(r.fromLocation, ctx);
}

/** Where the guest is dropped off. */
export function dropoffRegion(r: Reservation, ctx: PlanningContext): string {
  return regionOf(r.toLocation, ctx);
}

/** The time that matters for planning: planned pickup, else pickup, else flight time. */
export function planningTime(r: Reservation): string | null {
  return r.fulfillment?.plannedPickupTime || r.pickupTime || r.flightTime || null;
}

export function minutesOf(time: string | null | undefined): number | null {
  const m = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function slotLabel(time: string | null): string {
  const m = minutesOf(time);
  if (m === null) return 'no time';
  const start = Math.floor(m / SLOT_MINUTES) * SLOT_MINUTES;
  return `${hhmm(start)}–${hhmm(start + SLOT_MINUTES)}`;
}

export function paxOf(r: Reservation): number {
  return r.pax?.total ?? (r.pax?.adult ?? 0) + (r.pax?.child ?? 0) + (r.pax?.infant ?? 0);
}

export function isPrivate(r: Reservation, ctx: PlanningContext): boolean {
  return ctx.products.get(r.productId ?? '')?.transferType === TransferType.PRIVATE;
}

// --- Groups ---

export interface PlanningGroup {
  key: string;
  label: string;
  type: ReservationType;
  reservations: Reservation[]; // in time order
  pax: number;
  sortMinutes: number; // earliest time, groups are listed by it
}

function groupOf(r: Reservation, ctx: PlanningContext): { key: string; label: string } {
  const time = planningTime(r);
  switch (r.type) {
    case ReservationType.ARRIVAL: {
      const flight = r.flightNumber?.trim().toUpperCase() || 'No flight';
      return { key: `ARR|${flight}|${r.flightTime ?? ''}`, label: `Arrival · ${flight}${r.flightTime ? ' · ' + r.flightTime : ''}` };
    }
    case ReservationType.DEPARTURE: {
      const region = pickupRegion(r, ctx);
      const slot = slotLabel(time);
      return { key: `DEP|${region}|${slot}`, label: `Departure · ${region} · ${slot}` };
    }
    case ReservationType.EXCURSION: {
      const product = r.productName || 'Excursion';
      return { key: `EXC|${r.productId ?? product}`, label: `Excursion · ${product}` };
    }
    default: {
      const region = pickupRegion(r, ctx);
      const slot = slotLabel(time);
      const kind = r.type === ReservationType.SHUTTLE ? 'Shuttle' : 'Inter-hotel';
      return { key: `${r.type}|${region}|${slot}`, label: `${kind} · from ${region} · ${slot}` };
    }
  }
}

function byTime(a: Reservation, b: Reservation): number {
  return (minutesOf(planningTime(a)) ?? 9999) - (minutesOf(planningTime(b)) ?? 9999);
}

export function buildGroups(rows: Reservation[], ctx: PlanningContext): PlanningGroup[] {
  const groups = new Map<string, PlanningGroup>();
  for (const r of rows) {
    const { key, label } = groupOf(r, ctx);
    const g = groups.get(key) ?? { key, label, type: r.type, reservations: [], pax: 0, sortMinutes: 9999 };
    g.reservations.push(r);
    g.pax += paxOf(r);
    g.sortMinutes = Math.min(g.sortMinutes, minutesOf(planningTime(r)) ?? 9999);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, reservations: [...g.reservations].sort(byTime) }))
    .sort((a, b) => a.sortMinutes - b.sortMinutes || a.label.localeCompare(b.label));
}

// --- Suggestions ---

export interface TripSuggestion {
  key: string;
  name: string;
  startTime: string | null;
  reservations: Reservation[];
  pax: number;
  overCapacity: boolean; // a single booking bigger than seatsPerTrip
  isPrivate: boolean;
}

/** Packs reservations (in time order) into chunks of at most `seats` guests. */
function pack(rows: Reservation[], seats: number): Reservation[][] {
  const chunks: Reservation[][] = [];
  let current: Reservation[] = [];
  let pax = 0;
  for (const r of rows) {
    const p = paxOf(r);
    if (current.length > 0 && pax + p > seats) {
      chunks.push(current);
      current = [];
      pax = 0;
    }
    current.push(r);
    pax += p;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function earliest(rows: Reservation[]): string | null {
  const times = rows.map(planningTime).filter((t): t is string => minutesOf(t) !== null);
  return times.sort((a, b) => minutesOf(a)! - minutesOf(b)!)[0] ?? null;
}

export function suggestTrips(rows: Reservation[], ctx: PlanningContext, seatsPerTrip: number): TripSuggestion[] {
  const seats = Math.max(1, seatsPerTrip);
  const suggestions: TripSuggestion[] = [];

  const make = (name: string, list: Reservation[], priv: boolean): TripSuggestion => {
    const pax = list.reduce((s, r) => s + paxOf(r), 0);
    return {
      key: `${name}|${list.map((r) => r.id).join(',')}`,
      name,
      startTime: earliest(list),
      reservations: list,
      pax,
      overCapacity: pax > seats,
      isPrivate: priv,
    };
  };

  for (const group of buildGroups(rows, ctx)) {
    const privates = group.reservations.filter((r) => isPrivate(r, ctx));
    const shared = group.reservations.filter((r) => !isPrivate(r, ctx));

    for (const r of privates) {
      suggestions.push(make(`Private · ${r.guestName ?? ''} · ${group.label}`, [r], true));
    }

    // Arrivals of one flight go to different regions: one set of trips per destination region.
    const parts =
      group.type === ReservationType.ARRIVAL
        ? [...groupBy(shared, (r) => dropoffRegion(r, ctx)).entries()].map(([region, list]) => ({ suffix: ` → ${region}`, list }))
        : [{ suffix: '', list: shared }];

    for (const { suffix, list } of parts) {
      const chunks = pack(list, seats);
      chunks.forEach((chunk, i) => {
        const numbering = chunks.length > 1 ? ` (${i + 1}/${chunks.length})` : '';
        suggestions.push(make(`${group.label}${suffix}${numbering}`, chunk, false));
      });
    }
  }

  return suggestions.sort((a, b) => (minutesOf(a.startTime) ?? 9999) - (minutesOf(b.startTime) ?? 9999));
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    map.set(key, [...(map.get(key) ?? []), item]);
  }
  return map;
}
