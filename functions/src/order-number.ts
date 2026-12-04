import type { DocumentReference, Firestore } from 'firebase-admin/firestore';

/**
 * Sequential document numbers, one sequence per company and document kind.
 *
 * The counter lives at companies/{companyId}/counters/{counter}
 * ({ currentValue }), which Firestore rules close to every client.
 * A company's counter is created on its first document, starting after the
 * highest number that company already has (e.g. migrated documents), so
 * existing numbers are never reused.
 */

export interface Sequence {
  counter: string; // counter document id, e.g. 'salesOrders'
  collection: string; // collection holding the numbered documents
  field: string; // the number field on those documents
}

export const SALES_ORDER_SEQUENCE: Sequence = {
  counter: 'salesOrders',
  collection: 'sales-orders',
  field: 'orderNumber',
};

export const CREDIT_NOTE_SEQUENCE: Sequence = {
  counter: 'creditNotes',
  collection: 'credit-notes',
  field: 'creditNoteNumber',
};

export const PURCHASE_ORDER_SEQUENCE: Sequence = {
  counter: 'purchaseOrders',
  collection: 'purchase-orders',
  field: 'poNumber',
};

export const GROUP_INVOICE_SEQUENCE: Sequence = {
  counter: 'groupInvoices',
  collection: 'group-invoices',
  field: 'invoiceNumber',
};

export function counterRef(db: Firestore, companyId: string, seq: Sequence = SALES_ORDER_SEQUENCE): DocumentReference {
  return db.doc(`companies/${companyId}/counters/${seq.counter}`);
}

/** @deprecated kept for callers of the sales-order counter; use counterRef. */
export function orderCounterRef(db: Firestore, companyId: string): DocumentReference {
  return counterRef(db, companyId, SALES_ORDER_SEQUENCE);
}

/** Highest number already used by the company (0 when it has none). */
async function highestNumber(db: Firestore, companyId: string, seq: Sequence): Promise<number> {
  const snap = await db.collection(seq.collection).where('companyId', '==', companyId).select(seq.field).get();
  return snap.docs.reduce((max, d) => {
    const n = d.get(seq.field);
    return typeof n === 'number' && n > max ? n : max;
  }, 0);
}

/** Creates the company's counter if it does not exist yet. Safe to call concurrently. */
async function ensureCounter(db: Firestore, companyId: string, seq: Sequence): Promise<void> {
  const ref = counterRef(db, companyId, seq);
  if ((await ref.get()).exists) return;

  const start = await highestNumber(db, companyId, seq);
  try {
    await ref.create({ currentValue: start, seededFrom: 'existing-documents', seededAt: new Date() });
  } catch (error: any) {
    // Another document of the same company created it first: fine.
    if (error?.code !== 6 /* ALREADY_EXISTS */) throw error;
  }
}

/**
 * Gives the document the next number of its company's sequence.
 * Idempotent: a document that already has a positive number keeps it, so a
 * repeated trigger delivery does not consume a second number.
 * Returns the number, or null when the document has no companyId.
 */
export async function assignSequenceNumber(
  db: Firestore,
  docRef: DocumentReference,
  seq: Sequence,
): Promise<number | null> {
  const first = await docRef.get();
  const companyId = first.get('companyId');
  if (typeof companyId !== 'string' || !companyId) {
    console.error(`${seq.collection}/${docRef.id} has no companyId; no number assigned.`);
    return null;
  }

  await ensureCounter(db, companyId, seq);
  const ref = counterRef(db, companyId, seq);

  return db.runTransaction(async (tx) => {
    const current = await tx.get(docRef);
    const existing = current.get(seq.field);
    if (typeof existing === 'number' && existing > 0) return existing;

    const counter = await tx.get(ref);
    const next = (counter.get('currentValue') ?? 0) + 1;
    tx.set(ref, { currentValue: next }, { merge: true });
    tx.update(docRef, { [seq.field]: next });
    return next;
  });
}

/** Sales-order numbers (see assignSequenceNumber). */
export function assignOrderNumber(db: Firestore, orderRef: DocumentReference): Promise<number | null> {
  return assignSequenceNumber(db, orderRef, SALES_ORDER_SEQUENCE);
}
