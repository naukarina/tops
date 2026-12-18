// The partner pricelist (docs/b2b-api.md). No emulator or network needed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { toPricelistResponse, mauritiusDate } = require('../lib/b2b-pricelist.js');

// Mauritius midnight, as the date pickers store it
const mu = (iso) => new Date(`${iso}T00:00:00+04:00`);

const products = new Map([
  ['p1', { name: 'Airport transfer', productCategory: 'AIRPORT TRANSFER', unitType: 'ADULT', transferType: 'PRIVATE', vehicleCategoryName: 'Sedan', salesRepCommission: 10, validities: [{ price: 5 }] }],
  ['p2', { name: 'Old product', productCategory: 'EXCURSION', unitType: 'UNIT', transferType: 'SIC', documentStatus: 'INACTIVE' }],
]);

const pricelist = {
  id: 'pl1', name: 'TO 2027', currencyName: 'EUR', internalNote: 'secret',
  periods: [
    { validityFrom: mu('2026-01-01'), validityTo: mu('2026-06-30'), pricelistProducts: [{ baseProductId: 'p1', displayName: 'x', price: 20 }] },
    {
      validityFrom: mu('2027-01-01'), validityTo: mu('2027-12-31'),
      pricelistProducts: [
        { baseProductId: 'p1', displayName: '', price: 25 },
        { baseProductId: 'p2', displayName: 'Hidden', price: 9 },
        { baseProductId: 'gone', displayName: 'Gone', price: 9 },
      ],
    },
  ],
};

describe('B2B pricelist', () => {
  it('uses Mauritius dates', () => {
    assert.equal(mauritiusDate(mu('2027-03-01')), '2027-03-01');
  });

  it('lists current and future periods with visible products and pricelist prices only', () => {
    const response = toPricelistResponse('to1', [pricelist], products, '2026-12-18');
    assert.deepEqual(response, {
      version: 1,
      tourOperatorId: 'to1',
      pricelists: [{
        id: 'pl1', name: 'TO 2027', currency: 'EUR',
        periods: [{
          validFrom: '2027-01-01', validTo: '2027-12-31',
          items: [{ productId: 'p1', name: 'Airport transfer', category: 'AIRPORT TRANSFER', unitType: 'ADULT', transferType: 'PRIVATE', vehicleCategory: 'Sedan', price: 25 }],
        }],
      }],
    });
    assert.ok(!JSON.stringify(response).match(/secret|Commission|validities/));
  });

  it('leaves out hidden pricelists', () => {
    assert.deepEqual(toPricelistResponse('to1', [{ ...pricelist, documentStatus: 'ARCHIVED' }], products, '2026-12-18').pricelists, []);
  });
});
