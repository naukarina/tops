// Per-company order numbers, against the Firestore emulator.
// Run from the repo root: npm run test:functions
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const {
  assignOrderNumber,
  orderCounterRef,
  assignSequenceNumber,
  CREDIT_NOTE_SEQUENCE,
} = require('../lib/order-number.js');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run these tests through the Firestore emulator (npm run test:functions).');
}

const app = admin.initializeApp({ projectId: 'demo-tops-rules' }, 'order-number-test');
const db = app.firestore();

const KREOLA = 'company-kreola';
const OTHER = 'company-other';

async function clear() {
  for (const name of ['sales-orders', 'credit-notes', 'companies']) {
    await db.recursiveDelete(db.collection(name));
  }
}

async function newOrder(companyId, extra = {}) {
  const ref = db.collection('sales-orders').doc();
  await ref.set({ companyId, orderNumber: -1, ...extra });
  return ref;
}

beforeEach(clear);
after(async () => {
  await clear();
  await app.delete();
});

describe('assignOrderNumber', () => {
  it('starts each company at 1 and counts separately', async () => {
    assert.equal(await assignOrderNumber(db, await newOrder(KREOLA)), 1);
    assert.equal(await assignOrderNumber(db, await newOrder(KREOLA)), 2);
    assert.equal(await assignOrderNumber(db, await newOrder(OTHER)), 1);
    assert.equal(await assignOrderNumber(db, await newOrder(KREOLA)), 3);
    assert.equal(await assignOrderNumber(db, await newOrder(OTHER)), 2);

    assert.equal((await orderCounterRef(db, KREOLA).get()).get('currentValue'), 3);
    assert.equal((await orderCounterRef(db, OTHER).get()).get('currentValue'), 2);
  });

  it('continues after the highest existing number of that company only', async () => {
    await newOrder(KREOLA, { orderNumber: 57 });
    await newOrder(KREOLA, { orderNumber: 12 });
    await newOrder(OTHER, { orderNumber: 900 });

    assert.equal(await assignOrderNumber(db, await newOrder(KREOLA)), 58);
    assert.equal(await assignOrderNumber(db, await newOrder(OTHER)), 901);
  });

  it('gives unique, gap-free numbers to orders created at the same time', async () => {
    const orders = await Promise.all(Array.from({ length: 15 }, () => newOrder(KREOLA)));
    const numbers = await Promise.all(orders.map((ref) => assignOrderNumber(db, ref)));

    assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it('does not use a second number when the trigger runs twice', async () => {
    const ref = await newOrder(KREOLA);
    assert.equal(await assignOrderNumber(db, ref), 1);
    assert.equal(await assignOrderNumber(db, ref), 1);
    assert.equal(await assignOrderNumber(db, await newOrder(KREOLA)), 2);
  });

  it('numbers credit notes in their own sequence per company', async () => {
    await newOrder(KREOLA, { orderNumber: 40 });
    const cn = async (companyId) => {
      const ref = db.collection('credit-notes').doc();
      await ref.set({ companyId, creditNoteNumber: -1 });
      return ref;
    };
    assert.equal(await assignSequenceNumber(db, await cn(KREOLA), CREDIT_NOTE_SEQUENCE), 1);
    assert.equal(await assignSequenceNumber(db, await cn(KREOLA), CREDIT_NOTE_SEQUENCE), 2);
    assert.equal(await assignSequenceNumber(db, await cn(OTHER), CREDIT_NOTE_SEQUENCE), 1);
    // The sales-order sequence is untouched.
    assert.equal(await assignOrderNumber(db, await newOrder(KREOLA)), 41);
  });

  it('leaves orders without a company alone', async () => {
    const ref = db.collection('sales-orders').doc();
    await ref.set({ orderNumber: -1 });
    assert.equal(await assignOrderNumber(db, ref), null);
    assert.equal((await ref.get()).get('orderNumber'), -1);
  });
});
