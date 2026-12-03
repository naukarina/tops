import { FlightDirection, FlightDraft, Weekday } from '../models/flight.model';

/**
 * Parses an airport seasonal schedule workbook in the usual layout:
 *
 * - one sheet per weekday and direction, named e.g. "MON ARR", "TUE DEP",
 *   "THURS ARR" (other sheets such as summaries are ignored);
 * - a title row such as "WINTER 2026/27 - MONDAY(ARRIVALS)";
 * - a header row containing "FLT NO", with the columns
 *   SN | AIRLINES | FLT NO | TYPE | TIME | ROUTE | VALIDITY;
 * - TIME as 0625 / 625 (number or text);
 * - VALIDITY as one or more periods or single days without a year:
 *   "25OCT-27MAR", "03NOV-09FEB, 08MAR-27MAR", "28OCT", "28 DEC", "24NOV12JAN".
 *
 * Years are worked out from the season in the title: a winter season
 * "2026/27" runs from about October 2026 to March 2027, so July–December
 * dates fall in the first year and January–June in the second. A summer
 * season keeps everything in its year.
 */

export interface SheetData {
  sheet: string;
  data: unknown[][];
}

export interface ParseResult {
  season: string;
  flights: FlightDraft[];
  sheetsRead: string[];
  warnings: string[];
}

const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};

const DAYS: Record<string, Weekday> = {
  SUN: 0, SUNDAY: 0, MON: 1, MONDAY: 1, TUE: 2, TUES: 2, TUESDAY: 2, WED: 3, WEDNESDAY: 3,
  THU: 4, THUR: 4, THURS: 4, THURSDAY: 4, FRI: 5, FRIDAY: 5, SAT: 6, SATURDAY: 6,
};

interface SeasonInfo {
  label: string; // "WINTER 2026/27"
  firstYear: number;
  winter: boolean;
}

/** "WINTER 2026/27 - MONDAY(ARRIVALS)" → WINTER 2026/27. */
export function seasonFromTitle(title: string, fallbackYear: number): SeasonInfo {
  const t = title.toUpperCase();
  const winter = t.includes('WINTER');
  const m = /(\d{4})(?:\s*\/\s*(\d{2,4}))?/.exec(t);
  const firstYear = m ? Number(m[1]) : fallbackYear;
  const label = `${winter ? 'WINTER' : t.includes('SUMMER') ? 'SUMMER' : 'SEASON'} ${firstYear}${winter ? '/' + String((firstYear + 1) % 100).padStart(2, '0') : ''}`;
  return { label, firstYear, winter };
}

function dateIn(season: SeasonInfo, day: number, month: number): Date {
  const year = season.winter && month < 6 ? season.firstYear + 1 : season.firstYear;
  return new Date(year, month, day);
}

/** "25OCT-27MAR, 28 DEC, 24NOV12JAN" → [from, to] periods. Unreadable parts are returned in `unread`. */
export function parseValidity(text: string, season: SeasonInfo): { periods: [Date, Date][]; unread: string[] } {
  const periods: [Date, Date][] = [];
  const unread: string[] = [];
  for (const raw of text.toUpperCase().split(/[,;&]|\bAND\b/)) {
    const part = raw.trim();
    if (!part) continue;
    const dates = [...part.matchAll(/(\d{1,2})\s*([A-Z]{3})/g)]
      .filter((m) => m[2] in MONTHS)
      .map((m) => dateIn(season, Number(m[1]), MONTHS[m[2]]));
    if (dates.length === 1) periods.push([dates[0], dates[0]]);
    else if (dates.length === 2) periods.push([dates[0], dates[1]]);
    else unread.push(part);
  }
  for (const p of periods) {
    if (p[1] < p[0]) unread.push(`${p[0].toDateString()} after ${p[1].toDateString()}`);
  }
  return { periods: periods.filter((p) => p[1] >= p[0]), unread };
}

/** 625 / "0625" / "06:25" → "06:25"; null when unreadable. */
export function parseTime(value: unknown): string | null {
  if (value instanceof Date) {
    return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
  }
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits || digits.length > 4) return null;
  const padded = digits.padStart(4, '0');
  const h = Number(padded.slice(0, 2));
  const m = Number(padded.slice(2));
  if (h > 23 || m > 59) return null;
  return `${padded.slice(0, 2)}:${padded.slice(2)}`;
}

/** "MON ARR" → weekday + direction; null for other sheets. */
export function sheetKind(name: string): { weekday: Weekday; direction: FlightDirection } | null {
  const words = name.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean);
  const day = words.find((w) => w in DAYS);
  const dir = words.find((w) => w.startsWith('ARR') || w.startsWith('DEP'));
  if (!day || !dir) return null;
  return { weekday: DAYS[day], direction: dir.startsWith('ARR') ? 'ARRIVAL' : 'DEPARTURE' };
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export function parseFlightSchedule(sheets: SheetData[], fallbackYear = new Date().getFullYear()): ParseResult {
  const flights: FlightDraft[] = [];
  const warnings: string[] = [];
  const sheetsRead: string[] = [];
  let season: SeasonInfo | null = null;

  for (const { sheet, data } of sheets) {
    const kind = sheetKind(sheet);
    if (!kind) continue;
    const headerIndex = data.findIndex((row) => row.some((c) => text(c).toUpperCase().replace(/\s+/g, ' ').includes('FLT NO')));
    if (headerIndex < 0) {
      warnings.push(`${sheet}: no header row with "FLT NO", sheet skipped`);
      continue;
    }
    const titleRow = data.slice(0, headerIndex).find((row) => row.some((c) => text(c)));
    season ??= seasonFromTitle(text(titleRow?.find((c) => text(c))), fallbackYear);

    const header = data[headerIndex].map((c) => text(c).toUpperCase());
    const col = (...names: string[]) => header.findIndex((h) => names.some((n) => h.replace(/\s+/g, ' ').includes(n)));
    const iFlight = col('FLT NO', 'FLIGHT');
    const iAirline = col('AIRLINE');
    const iType = col('TYPE', 'AIRCRAFT');
    const iTime = col('TIME', 'STA', 'STD');
    const iRoute = col('ROUTE', 'FROM', 'TO');
    const iValidity = col('VALIDITY', 'PERIOD');
    if ([iFlight, iTime, iValidity].some((i) => i < 0)) {
      warnings.push(`${sheet}: missing FLT NO, TIME or VALIDITY column, sheet skipped`);
      continue;
    }
    sheetsRead.push(sheet);

    data.slice(headerIndex + 1).forEach((row, i) => {
      const flightNumber = text(row[iFlight]).toUpperCase().replace(/\s+/g, '');
      if (!flightNumber) return; // empty or note row
      const where = `${sheet} row ${headerIndex + i + 2} (${flightNumber})`;
      const time = parseTime(row[iTime]);
      if (!time) {
        warnings.push(`${where}: time "${text(row[iTime])}" not readable, skipped`);
        return;
      }
      const { periods, unread } = parseValidity(text(row[iValidity]), season!);
      unread.forEach((u) => warnings.push(`${where}: validity "${u}" not readable`));
      if (periods.length === 0) {
        warnings.push(`${where}: no validity, skipped`);
        return;
      }
      for (const [validFrom, validTo] of periods) {
        flights.push({
          season: season!.label,
          direction: kind.direction,
          weekday: kind.weekday,
          flightNumber,
          airline: iAirline >= 0 ? text(row[iAirline]) : '',
          time,
          route: iRoute >= 0 ? text(row[iRoute]).toUpperCase() : '',
          aircraft: iType >= 0 ? text(row[iType]) || null : null,
          validFrom,
          validTo,
          source: 'IMPORT',
          remarks: null,
        });
      }
    });
  }

  // A validity period may include days that are not this sheet's weekday; that is fine:
  // the flight only applies on its weekday within the period.
  return { season: season?.label ?? `SEASON ${fallbackYear}`, flights, sheetsRead, warnings };
}

/** Stable id, so importing the same schedule again updates instead of duplicating. */
export function flightKey(f: Pick<FlightDraft, 'season' | 'direction' | 'weekday' | 'flightNumber' | 'time' | 'validFrom'>): string {
  const d = f.validFrom;
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return [f.season, f.direction, f.weekday, f.flightNumber, f.time.replace(':', ''), ymd]
    .join('_')
    .replace(/[^A-Za-z0-9_]/g, '');
}
