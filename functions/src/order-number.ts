import type { DocumentReference, Firestore } from 'firebase-admin/firestore';

/**
 * Sequential sales-order numbers, one sequence per company.
 *
 * The counter lives at companies/{companyId}/counters/salesOrders
 * ({ currentValue }), which Firestore rules close to every client.
 * A company's counter is created on its first order, starting after the
 * highest orderNumber that company already has (e.g. migrated orders), so
 * existing numbers are never reused.
 */

export function orderCounterRef(db: Firestore, companyId: string): DocumentReference {
  return db.doc(`companies/${companyId}/counters/salesOrders`);
}

/** Highest orderNumber already used by the company (0 when it has none). */
async function highestOrderNumber(db: Firestore, companyId: string): Promise<number> {
  const snap = await db
    .collection('sales-orders')
    .where('companyId', '==', companyId)
    .select('orderNumber')
    .get();
  return snap.docs.reduce((max, d) => {
    const n = d.get('orderNumber');
    return typeof n === 'number' && n > max ? n : max;
  }, 0);
}

/** Creates the company's counter if it does not exist yet. Safe to call concurrently. */
async function ensureCounter(db: Firestore, companyId: string): Promise<void> {
  const ref = orderCounterRef(db, companyId);
  if ((await ref.get()).exists) return;

  const start = await highestOrderNumber(db, companyId);
  try {
    await ref.create({ currentValue: start, seededFrom: 'existing-orders', seededAt: new Date() });
  } catch (error: any) {
    // Another order of the same company created it first: fine.
    if (error?.code !== 6 /* ALREADY_EXISTS */) throw error;
  }
}

/**
 * Gives the order the next number of its company's sequence.
 * Idempotent: an order that already has a positive number keeps it, so a
 * repeated trigger delivery does not consume a second number.
 * Returns the order's number, or null when the order has no companyId.
 */
export async function assignOrderNumber(
  db: Firestore,
  orderRef: DocumentReference,
): Promise<number | null> {
  const first = await orderRef.get();
  const companyId = first.get('companyId');
  if (typeof companyId !== 'string' || !companyId) {
    console.error(`Sales order ${orderRef.id} has no companyId; no order number assigned.`);
    return null;
  }

  await ensureCounter(db, companyId);
  const counterRef = orderCounterRef(db, companyId);

  return db.runTransaction(async (tx) => {
    const order = await tx.get(orderRef);
    const existing = order.get('orderNumber');
    if (typeof existing === 'number' && existing > 0) return existing;

    const counter = await tx.get(counterRef);
    const next = (counter.get('currentValue') ?? 0) + 1;
    tx.set(counterRef, { currentValue: next }, { merge: true });
    tx.update(orderRef, { orderNumber: next });
    return next;
  });
}
