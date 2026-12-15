// Partner lists for the Kreola hotel API, against the Firestore emulator.
// Run from the repo root: npm run test:functions
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { checkAccess, listHotels, listTourOperators, PartnerApiError } = require('../lib/partner-api.js');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run these tests through the Firestore emulator (npm run test:functions).');
}

const app = admin.initializeApp({ projectId: 'demo-tops-rules' }, 'partner-api-test');
const db = app.firestore();
const C = 'company-kreola';
const OTHER = 'company-other';

const partner = (id, data) => db.collection('partners').doc(id).set({ companyId: C, documentStatus: 'ACTIVE', isActive: true, ...data });

before(async () => {
  for (const name of ['partners', 'companies']) await db.recursiveDelete(db.collection(name));
  await db.collection('companies').doc(C).set({ name: 'KREOLA', type: 'DMC' });
  await db.collection('companies').doc(C).collection('private').doc('partnerApi').set({ key: 'secret-key-123' });
  await db.collection('companies').doc(OTHER).set({ name: 'OTHER', type: 'DMC' });

  await partner('h1', {
    type: 'HOTEL', name: 'Palms Hotel', contactInfo: { address: '66 St Jean Road', town: 'Quatre Bornes' },
    hotelInfo: { starRating: 3, region: 'WEST', zone: 'West 1' }, extensions: { kreola: { hotelId: 'h1' } },
  });
  await partner('h2', { type: 'HOTEL', name: 'New TOPS Hotel', hotelInfo: { region: 'SOUTH_EAST' } }); // created in TOPS: no zone
  await partner('h3', { type: 'HOTEL', name: 'Closed Hotel', isActive: false, extensions: { kreola: { hotelId: 'h3' } } });
  await partner('h4', { type: 'HOTEL', name: 'Partner only', extensions: { kreola: { partnerType: 'HOTEL' } } });
  await partner('h5', { type: 'HOTEL', name: 'Deleted', documentStatus: 'DELETED' });
  await partner('h6', { type: 'HOTEL', name: 'Other company hotel', companyId: OTHER });

  await partner('t1', {
    type: 'TOUR_OPERATOR', name: 'Exotismes', currencyName: 'EUR', remarks: 'France',
    extensions: { kreola: { tourOperatorCode: 12, paymentType: 'PREPAID' } }, updatedAt: new Date('2026-12-01T10:00:00Z'),
  });
  await partner('t2', { type: 'TOUR_OPERATOR', name: 'Old TO', currencyName: 'MUR', isActive: false, extensions: { kreola: { tourOperatorCode: null } } });
  await partner('t3', { type: 'TOUR_OPERATOR', name: 'Billing only', currencyName: 'EUR', extensions: { kreola: { partnerType: 'TOUR_OPERATOR' } } });
  await partner('s1', { type: 'SUPPLIER', name: 'A supplier' });
});

after(async () => {
  await app.delete();
});

describe('checkAccess', () => {
  it('accepts the company key and returns the company', async () => {
    const company = await checkAccess(db, C, 'secret-key-123');
    assert.equal(company.name, 'KREOLA');
  });

  it('refuses a wrong key, a missing key, and a company without a key', async () => {
    await assert.rejects(checkAccess(db, C, 'wrong'), (e) => e instanceof PartnerApiError && e.status === 403);
    await assert.rejects(checkAccess(db, C, undefined), (e) => e instanceof PartnerApiError && e.status === 401);
    await assert.rejects(checkAccess(db, OTHER, 'secret-key-123'), (e) => e.status === 403);
    await assert.rejects(checkAccess(db, 'no-such-company', 'secret-key-123'), (e) => e.status === 403);
  });
});

describe('listHotels', () => {
  it('lists the active hotels of the company in the old API shape', async () => {
    const hotels = await listHotels(db, C);
    assert.deepEqual(hotels, [
      { hotelId: 'h2', name: 'New TOPS Hotel', address: '', city: '', region: 'South East', stars: 0 },
      { hotelId: 'h1', name: 'Palms Hotel', address: '66 St Jean Road', city: 'Quatre Bornes', region: 'West 1', stars: 3 },
    ]);
  });
});

describe('listTourOperators', () => {
  it('lists tour operators with dmc, currency and deactivated, without billing-only partners', async () => {
    const company = (await db.collection('companies').doc(C).get()).data();
    const tos = await listTourOperators(db, C, company);
    assert.deepEqual(tos, [
      {
        tourOperatorId: 't1', name: 'Exotismes', currency: 'EUR', deactivated: false, dmc: 'KREOLA',
        paymentType: 'PREPAID', remarks: 'France', tourOperatorCode: 12, lastModified: '2026-12-01 14:00:00',
      },
      {
        tourOperatorId: 't2', name: 'Old TO', currency: 'MUR', deactivated: true, dmc: 'KREOLA',
        paymentType: '', remarks: '', tourOperatorCode: null, lastModified: '',
      },
    ]);
  });
});
