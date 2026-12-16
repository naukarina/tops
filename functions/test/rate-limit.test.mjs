// Per-user rate limits, against the Firestore emulator.
// Run from the repo root: npm run test:functions
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { consumeRateLimit, MINUTE_MS, DAY_MS } = require('../lib/rate-limit.js');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run these tests through the Firestore emulator (npm run test:functions).');
}

const db = admin.initializeApp({ projectId: 'demo-tops-rules' }, 'rate-limit-test').firestore();
const limits = [
  { max: 2, windowMs: MINUTE_MS },
  { max: 3, windowMs: DAY_MS },
];
const noon = Date.UTC(2026, 0, 1, 12);

describe('rate limit', () => {
  it('enforces the minute and day limits, per key', async () => {
    const key = `user-${Date.now()}`;
    const call = (at, who = key) => consumeRateLimit(db, who, limits, at);

    assert.equal(await call(noon), true);
    assert.equal(await call(noon + 1), true);
    assert.equal(await call(noon + 2), false); // minute used up
    assert.equal(await call(noon + 3, `${key}-other`), true);

    // Next minute: the rejected call did not count, so one call is left for the day
    assert.equal(await call(noon + MINUTE_MS), true);
    assert.equal(await call(noon + 2 * MINUTE_MS), false);
    assert.equal(await call(noon + DAY_MS), true);
  });
});
