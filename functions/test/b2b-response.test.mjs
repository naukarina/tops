// The B2B response formats (docs/b2b-api.md). No emulator or network needed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { toHotelsResponse, toPricesResponse } = require('../lib/b2b-response.js');

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const nights = [{ date: '2027-03-01', price: 100 }, { date: '2027-03-02', price: 110.4 }];

describe('B2B responses', () => {
  it('lists hotels with their active markets only', () => {
    const response = toHotelsResponse(['GB'], [
      {
        externalHotelId: 7, name: 'Palms', secret: 'x',
        hotelMarkets: [
          { id: 1, country: 'GB', currency: 'GBP', margin: 10 },
          { id: 2, country: 'FR', currency: 'EUR', active: false },
        ],
      },
    ]);
    assert.deepEqual(response, {
      version: 1,
      countries: ['GB'],
      hotels: [{ externalHotelId: '7', name: 'Palms', markets: [{ id: 1, country: 'GB', currency: 'GBP' }] }],
    });
  });

  it('returns priced offers per market, without fields of the raw response', () => {
    const response = toPricesResponse(
      { externalHotelId: '7', startDate: '2027-03-01', endDate: '2027-03-03' },
      [{ id: 1, country: 'GB', currency: 'GBP' }],
      [
        {
          hotelMarketId: 1,
          internalNote: 'x',
          availableRooms: [
            {
              roomCandidateId: 1, roomId: 5, roomName: 'Double',
              regularRoomPricesPerDays: nights,
              mealPlans: [{ name: 'Breakfast' }],
            },
          ],
        },
      ],
    );
    const [market] = response.markets;
    assert.equal(market.country, 'GB');
    assert.equal(market.currency, 'GBP');
    const [offer] = market.offers;
    assert.equal(offer.price, 211); // 210.4 rounded up
    assert.equal(offer.promotion, null);
    assert.equal(offer.discount, null);
    assert.equal(offer.breakdown[0].roomFormula, null);
    assert.ok(!JSON.stringify(response).includes('internalNote'));
  });

  it('prices exactly like TOPS: the parser is a copy of the app one', () => {
    assert.equal(
      source('../src/offer-parser.ts'),
      source('../../src/app/features/accommodations/services/offer-parser.ts'),
      'offer-parser.ts differs between functions/src and the app: apply the change to both',
    );
  });
});
