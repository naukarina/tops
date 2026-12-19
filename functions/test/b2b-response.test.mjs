// The B2B response formats (docs/b2b-api.md). No emulator or network needed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { toHotelsResponse, toPricesResponse, toHotelContent } = require('../lib/b2b-response.js');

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
      hotels: [{
        externalHotelId: '7', name: 'Palms',
        starRating: null, region: null, description: null, cancellationPolicy: null, checkInOutPolicy: null,
        isGolfHotel: false, golfIncluded: [], golfExcluded: [], golfPdf: null, factsheetPdf: null, photos: [],
        markets: [{ id: 1, country: 'GB', currency: 'GBP' }],
      }],
    });
  });

  const pdf = { name: 'golf.pdf', size: 10, url: 'https://example.com/golf.pdf' };
  const factsheet = { name: 'fact.pdf', size: 20, url: 'https://example.com/fact.pdf' };
  const photos = [{ name: 'a.jpg', url: 'https://example.com/a.jpg' }, { name: 'b.jpg', url: 'https://example.com/b.jpg' }];
  const partner = {
    hotelInfo: { starRating: 5, region: 'NORTH', zone: 'North 5' },
    remarks: 'internal',
    hotelDetails: {
      description: '<p>Nice</p>', cancellationPolicy: '', checkInOutPolicy: '<p>14:00</p>',
      isGolfHotel: true, golfIncluded: ['Green fees', ' '], golfExcluded: ['Caddie'], golfPdf: { path: 'x' },
    },
  };

  it('adds the TOPS content of a hotel', () => {
    const content = toHotelContent(partner, { golfPdf: pdf, factsheetPdf: factsheet, photos });
    assert.deepEqual(content, {
      starRating: 5, region: 'NORTH', description: '<p>Nice</p>', cancellationPolicy: null,
      checkInOutPolicy: '<p>14:00</p>', isGolfHotel: true, golfIncluded: ['Green fees'], golfExcluded: ['Caddie'], golfPdf: pdf,
      factsheetPdf: factsheet, photos,
    });
    const response = toHotelsResponse([], [{ externalHotelId: 7, name: 'Palms', hotelMarkets: [] }], new Map([['7', content]]));
    assert.equal(response.hotels[0].starRating, 5);
    assert.ok(!JSON.stringify(response).match(/internal|North 5/));
  });

  it('gives the golf lists and PDF only for golf hotels, the fact sheet and photos always', () => {
    const content = toHotelContent(
      { ...partner, hotelDetails: { ...partner.hotelDetails, isGolfHotel: false } },
      { golfPdf: pdf, factsheetPdf: factsheet, photos },
    );
    assert.deepEqual([content.isGolfHotel, content.golfIncluded, content.golfExcluded, content.golfPdf], [false, [], [], null]);
    assert.deepEqual([content.factsheetPdf, content.photos], [factsheet, photos]);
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
