// Per-user rate limits, counted in Firestore so they hold across function instances.
// The rate-limits collection is not listed in firestore.rules, so clients cannot read or reset it.
import type { Firestore } from 'firebase-admin/firestore';

export interface Limit {
  max: number;
  windowMs: number; // fixed windows: a "day" resets at midnight UTC
}

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * Counts one call against every limit. Returns false, leaving nothing to save,
 * when any of them is already used up: rejected calls do not count.
 */
export async function consumeRateLimit(
  db: Firestore,
  key: string,
  limits: Limit[],
  now: number = Date.now(),
): Promise<boolean> {
  const ref = db.collection('rate-limits').doc(key);
  return db.runTransaction(async (tx) => {
    const saved = (await tx.get(ref)).data() ?? {};
    const next: Record<string, { start: number; count: number }> = {};
    for (const { max, windowMs } of limits) {
      const start = now - (now % windowMs);
      const window = saved[String(windowMs)];
      const count = window?.start === start ? window.count : 0;
      if (count >= max) return false;
      next[String(windowMs)] = { start, count: count + 1 };
    }
    tx.set(ref, next);
    return true;
  });
}
