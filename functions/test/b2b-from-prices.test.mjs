// "From" prices for the B2B hotel list (docs/b2b-api.md). No emulator or network needed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cheapestPerMarket, nightsBetween, createLimiter, TtlCache } = require('../lib/b2b-from-prices.js');

const offer = (roomCandidateId, price, mealPlan = 'Breakfast', isDiscounted = false) =>
  ({ roomCandidateId, price, mealPlan, isDiscounted });

const prices = {
  markets: [
    {
      marketId: 11, country: 'GB', currency: 'GBP',
      offers: [offer(1, 300), offer(1, 250, 'Room only'), offer(2, 200, 'Half board', true), offer(2, 220)],
    },
    // Room 2 has no offer in this market
    { marketId: 12, country: 'FR', currency: 'EUR', offers: [offer(1, 100)] },
  ],
};

describe('B2B from prices', () => {
  it('counts nights and refuses invalid dates', () => {
    assert.equal(nightsBetween('2026-12-21', '2026-12-23'), 2);
    assert.equal(nightsBetween('2026-12-21', 'tomorrow'), null);
    assert.equal(nightsBetween(undefined, '2026-12-23'), null);
  });

  it('adds up the cheapest offer of every room, per market', () => {
    assert.deepEqual(cheapestPerMarket(prices, [1, 2], 3), [
      {
        marketId: 11, country: 'GB', currency: 'GBP', price: 450, pricePerNight: 150,
        mealPlans: ['Room only', 'Half board'], isDiscounted: true,
      },
    ]);
  });

  it('gives a market for a single room', () => {
    const [gb, fr] = cheapestPerMarket(prices, [1], 4);
    assert.deepEqual([gb.price, gb.pricePerNight, fr.price, fr.pricePerNight], [250, 63, 100, 25]);
  });

  it('runs at most the given number of tasks at once', async () => {
    const limit = createLimiter(2);
    let running = 0;
    let peak = 0;
    const task = () => limit(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    });
    await Promise.all(Array.from({ length: 7 }, task));
    assert.equal(peak, 2);
  });

  it('caches until the entry expires, dropping the oldest when full', () => {
    let time = 0;
    const cache = new TtlCache(1000, 2, () => time);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    assert.equal(cache.get('a'), undefined);
    assert.equal(cache.get('c'), 3);
    time = 1000;
    assert.equal(cache.get('c'), undefined);
  });
});
