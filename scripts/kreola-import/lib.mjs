// Shared helpers for the kreola-tops → TOPS import.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
/** firebase-admin from the functions package (no extra install). */
export const admin = require('../../functions/node_modules/firebase-admin');
export const { Timestamp, FieldValue } = admin.firestore;

/** Mauritius is UTC+4 all year: a service day starts at 00:00 local. */
const TZ = '+04:00';

/**
 * Reads every export file of a folder. Collections exported more than once
 * (e.g. all guests plus a date range) are merged by document id.
 */
export function loadExport(dir) {
  const byCollection = {};
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('export-manifest'));
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (j.format !== 'kreola-tops-export') continue;
    const map = (byCollection[j.collection] ??= new Map());
    for (const d of j.documents) map.set(d._id, revive(d));
  }
  return Object.fromEntries(Object.entries(byCollection).map(([k, m]) => [k, [...m.values()]]));
}

/** Turns the export tags back into values: {$timestamp} → Date. */
function revive(v) {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    if (typeof v.$timestamp === 'string') return new Date(v.$timestamp);
    if (typeof v.$ref === 'string') return v.$ref;
    if (Array.isArray(v.$geo)) return { latitude: v.$geo[0], longitude: v.$geo[1] };
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = revive(x);
    return o;
  }
  return v;
}

/**
 * A Kreola date: '2026-11-07', '2026-11-07T00:00:00', '2026-11-07 18:45(:30)',
 * '07/11/2026', a Date or a Timestamp-like. Returns a Date, or null.
 * `dayOnly` gives 00:00 Mauritius time of that day.
 */
export function parseDate(v, dayOnly = false) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v) ? null : dayOnly ? dayStart(isoDay(v)) : v;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    if (dayOnly || !m[4]) return dayStart(day);
    const d = new Date(`${day}T${m[4]}:${m[5]}:${m[6] ?? '00'}${TZ}`);
    return isNaN(d) ? null : d;
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return dayStart(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  return null;
}

function dayStart(day) {
  const d = new Date(`${day}T00:00:00${TZ}`);
  return isNaN(d) ? null : d;
}

/** 'YYYY-MM-DD' of a Date in Mauritius time. */
export function isoDay(d) {
  return new Date(d.getTime() + 4 * 3600e3).toISOString().slice(0, 10);
}

export const ts = (d) => (d ? Timestamp.fromDate(d) : null);
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const num = (v) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && isFinite(n) ? n : 0;
};
export const str = (v) => (v == null || v === '' ? null : String(v).trim() || null);
export const fullName = (u) => (u ? [u.firstname, u.lastname].filter(Boolean).join(' ').trim() || null : null);

/** Drops undefined values (Firestore rejects them), deeply. */
export function clean(v) {
  if (Array.isArray(v)) return v.map(clean);
  if (v instanceof Date || v instanceof Timestamp) return v;
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) o[k] = clean(x);
    return o;
  }
  return v;
}
