// Tenant isolation tests for firestore.rules.
// Run from the repo root: npm run test:rules  (starts the Firestore emulator; needs Java)
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const rules = readFileSync(fileURLToPath(new URL('../../firestore.rules', import.meta.url)), 'utf8');

const KREOLA = 'company-kreola';
const OTHER = 'company-other';

// Collections that hold one company's business data.
const TENANT_COLLECTIONS = [
  'partners',
  'guests',
  'items',
  'products',
  'pricelists',
  'currencies',
  'vehicle-categories',
  'accommodations',
  'sales-orders',
  'reservations',
  'features',
  'extAtsCatalog',
  'trips',
  'purchase-orders',
  'group-invoices',
  'vehicles',
  'drivers',
  'guides',
  'payments',
  'expenses',
  'remittances',
  'flights',
];

const USERS = {
  anna: { companyId: KREOLA, displayName: 'Anna (Kreola staff)', roles: [], permissions: { 'app-features': 'admin' }, isActive: true },
  ben: { companyId: KREOLA, displayName: 'Ben (Kreola user admin)', roles: [], permissions: { users: 'admin' }, isActive: true },
  olga: { companyId: OTHER, displayName: 'Olga (other DMC staff)', roles: [], permissions: { users: 'admin', 'app-features': 'admin' }, isActive: true },
  root: { companyId: KREOLA, displayName: 'Root (platform admin)', roles: ['superadmin'], permissions: {}, isActive: true },
  b2b: { companyId: KREOLA, displayName: 'B2B partner', roles: [], permissions: {}, isActive: true, b2bMerchantId: 42, b2bExternalMerchantId: 'm-42' },
  gone: { companyId: KREOLA, displayName: 'Former employee', roles: [], permissions: {}, isActive: false },
};

let env;

const as = (uid) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tops-rules',
    firestore: { rules },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'companies', KREOLA), { name: 'Kreola', type: 'DMC' });
    await setDoc(doc(db, 'companies', OTHER), { name: 'Other DMC', type: 'DMC' });
    for (const [uid, profile] of Object.entries(USERS)) {
      await setDoc(doc(db, 'users', uid), profile);
    }
    for (const name of TENANT_COLLECTIONS) {
      await setDoc(doc(db, name, `${name}-kreola`), { companyId: KREOLA, name: 'Kreola doc' });
      await setDoc(doc(db, name, `${name}-other`), { companyId: OTHER, name: 'Other doc' });
    }
    await setDoc(doc(db, 'reservations/reservations-kreola/changes/c1'), {
      companyId: KREOLA,
      reservationId: 'reservations-kreola',
      status: 'ACCEPTED',
    });
    await setDoc(doc(db, 'reservations/reservations-other/changes/c1'), {
      companyId: OTHER,
      reservationId: 'reservations-other',
      status: 'ACCEPTED',
    });
    await setDoc(doc(db, 'counters', 'salesOrders'), { currentValue: 10 });
    await setDoc(doc(db, 'credit-notes', 'cn-kreola'), { companyId: KREOLA, total: 5 });
    await setDoc(doc(db, 'credit-notes', 'cn-other'), { companyId: OTHER, total: 5 });
  });
});

describe('business collections: staff see and change only their own company', () => {
  for (const name of TENANT_COLLECTIONS) {
    describe(name, () => {
      it('reads own company document', async () => {
        await assertSucceeds(getDoc(doc(as('anna'), name, `${name}-kreola`)));
      });

      it('cannot read another company document', async () => {
        await assertFails(getDoc(doc(as('anna'), name, `${name}-other`)));
      });

      it('lists only with a filter on its own company', async () => {
        await assertSucceeds(getDocs(query(collection(as('anna'), name), where('companyId', '==', KREOLA))));
        await assertFails(getDocs(query(collection(as('anna'), name), where('companyId', '==', OTHER))));
        await assertFails(getDocs(collection(as('anna'), name)));
      });

      it('creates only in its own company', async () => {
        await assertSucceeds(addDoc(collection(as('anna'), name), { companyId: KREOLA, name: 'new' }));
        await assertFails(addDoc(collection(as('anna'), name), { companyId: OTHER, name: 'planted' }));
        await assertFails(addDoc(collection(as('anna'), name), { name: 'no company' }));
      });

      it('updates its own document but cannot move it to another company', async () => {
        await assertSucceeds(updateDoc(doc(as('anna'), name, `${name}-kreola`), { name: 'renamed' }));
        await assertFails(updateDoc(doc(as('anna'), name, `${name}-kreola`), { companyId: OTHER }));
      });

      it('cannot update or delete another company document', async () => {
        await assertFails(updateDoc(doc(as('anna'), name, `${name}-other`), { name: 'hacked' }));
        await assertFails(deleteDoc(doc(as('anna'), name, `${name}-other`)));
      });

      it('B2B partners, inactive users and anonymous visitors get nothing', async () => {
        await assertFails(getDoc(doc(as('b2b'), name, `${name}-kreola`)));
        await assertFails(getDoc(doc(as('gone'), name, `${name}-kreola`)));
        await assertFails(getDoc(doc(anon(), name, `${name}-kreola`)));
        await assertFails(addDoc(collection(as('b2b'), name), { companyId: KREOLA }));
      });

      it('the platform admin reaches every company', async () => {
        await assertSucceeds(getDoc(doc(as('root'), name, `${name}-other`)));
      });
    });
  }
});

describe('sales order list searches', () => {
  it('run on the own company only', async () => {
    const searches = [
      [where('guestArrivalDate', '>=', new Date(2026, 0, 1)), where('guestArrivalDate', '<=', new Date(2026, 1, 1))],
      [where('searchKeys', 'array-contains', 'nic'), limit(300)],
      [where('orderNumber', '==', 1)],
    ];
    const find = (company, search) =>
      getDocs(query(collection(as('anna'), 'sales-orders'), where('companyId', '==', company), ...search));
    for (const search of searches) {
      await assertSucceeds(find(KREOLA, search));
      await assertFails(find(OTHER, search));
    }
    // Orders by id (activity search): another company's order is never returned.
    await assertSucceeds(find(KREOLA, [where(documentId(), 'in', ['sales-orders-kreola'])]));
    await assertFails(find(OTHER, [where(documentId(), 'in', ['sales-orders-other'])]));
  });
});

describe('purchase orders: only drafts can be deleted', () => {
  it('deletes a draft of its own company, never an issued one', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'purchase-orders', 'po-draft'), { companyId: KREOLA, status: 'DRAFT' });
      await setDoc(doc(db, 'purchase-orders', 'po-issued'), { companyId: KREOLA, status: 'ISSUED' });
      await setDoc(doc(db, 'purchase-orders', 'po-other-draft'), { companyId: OTHER, status: 'DRAFT' });
    });
    await assertFails(deleteDoc(doc(as('anna'), 'purchase-orders', 'po-issued')));
    await assertFails(deleteDoc(doc(as('anna'), 'purchase-orders', 'po-other-draft')));
    await assertSucceeds(deleteDoc(doc(as('anna'), 'purchase-orders', 'po-draft')));
  });
});

describe('grouped invoices: only drafts can be deleted', () => {
  it('deletes a draft of its own company, never an issued one', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'group-invoices', 'gi-draft'), { companyId: KREOLA, status: 'DRAFT' });
      await setDoc(doc(db, 'group-invoices', 'gi-issued'), { companyId: KREOLA, status: 'ISSUED' });
      await setDoc(doc(db, 'group-invoices', 'gi-other-draft'), { companyId: OTHER, status: 'DRAFT' });
    });
    await assertFails(deleteDoc(doc(as('anna'), 'group-invoices', 'gi-issued')));
    await assertFails(deleteDoc(doc(as('anna'), 'group-invoices', 'gi-other-draft')));
    await assertSucceeds(deleteDoc(doc(as('anna'), 'group-invoices', 'gi-draft')));
  });
});

describe('credit notes: company-only and never deleted', () => {
  it('reads and issues in its own company only', async () => {
    await assertSucceeds(addDoc(collection(as('anna'), 'credit-notes'), { companyId: KREOLA, total: 10 }));
    await assertFails(addDoc(collection(as('anna'), 'credit-notes'), { companyId: OTHER, total: 10 }));
    await assertFails(getDoc(doc(as('anna'), 'credit-notes', 'cn-other')));
    await assertSucceeds(getDoc(doc(as('anna'), 'credit-notes', 'cn-kreola')));
  });

  it('cannot be deleted, not even by the platform admin', async () => {
    await assertFails(deleteDoc(doc(as('anna'), 'credit-notes', 'cn-kreola')));
    await assertFails(deleteDoc(doc(as('root'), 'credit-notes', 'cn-kreola')));
  });
});

describe('features need admin on app-features to change', () => {
  it('a staff member without that permission cannot add menu entries', async () => {
    await assertFails(addDoc(collection(as('ben'), 'features'), { companyId: KREOLA, key: 'x' }));
  });

  it('an app-features admin can, in its own company only', async () => {
    await assertSucceeds(addDoc(collection(as('anna'), 'features'), { companyId: KREOLA, key: 'x' }));
    await assertFails(addDoc(collection(as('anna'), 'features'), { companyId: OTHER, key: 'x' }));
  });
});

describe('reservation change history follows the parent reservation', () => {
  it('reads own history, not another company history', async () => {
    await assertSucceeds(getDocs(collection(as('anna'), 'reservations/reservations-kreola/changes')));
    await assertFails(getDocs(collection(as('anna'), 'reservations/reservations-other/changes')));
  });

  it('appends only to own reservations, with matching company and reservation id', async () => {
    const own = collection(as('anna'), 'reservations/reservations-kreola/changes');
    await assertSucceeds(addDoc(own, { companyId: KREOLA, reservationId: 'reservations-kreola' }));
    await assertFails(addDoc(own, { companyId: OTHER, reservationId: 'reservations-kreola' }));
    await assertFails(
      addDoc(collection(as('anna'), 'reservations/reservations-other/changes'), {
        companyId: OTHER,
        reservationId: 'reservations-other',
      }),
    );
  });

  it('history cannot be rewritten', async () => {
    await assertFails(updateDoc(doc(as('anna'), 'reservations/reservations-kreola/changes/c1'), { status: 'DENIED' }));
    await assertFails(deleteDoc(doc(as('anna'), 'reservations/reservations-kreola/changes/c1')));
  });
});

describe('companies', () => {
  it('everyone signed in reads only their own company', async () => {
    await assertSucceeds(getDoc(doc(as('anna'), 'companies', KREOLA)));
    await assertSucceeds(getDoc(doc(as('b2b'), 'companies', KREOLA)));
    await assertFails(getDoc(doc(as('anna'), 'companies', OTHER)));
  });

  it('only the platform admin lists or changes companies', async () => {
    await assertFails(getDocs(collection(as('anna'), 'companies')));
    await assertFails(updateDoc(doc(as('anna'), 'companies', KREOLA), { baseCurrency: 'EUR' }));
    await assertSucceeds(getDocs(collection(as('root'), 'companies')));
    await assertSucceeds(updateDoc(doc(as('root'), 'companies', OTHER), { baseCurrency: 'EUR' }));
  });
});

describe('users', () => {
  it('everyone reads their own profile, B2B partners included', async () => {
    await assertSucceeds(getDoc(doc(as('b2b'), 'users', 'b2b')));
    await assertSucceeds(getDoc(doc(as('gone'), 'users', 'gone')));
  });

  it('staff read colleagues, never users of another company', async () => {
    await assertSucceeds(getDoc(doc(as('anna'), 'users', 'ben')));
    await assertSucceeds(getDocs(query(collection(as('anna'), 'users'), where('companyId', '==', KREOLA))));
    await assertFails(getDoc(doc(as('anna'), 'users', 'olga')));
    await assertFails(getDocs(query(collection(as('anna'), 'users'), where('companyId', '==', OTHER))));
    await assertFails(getDoc(doc(as('b2b'), 'users', 'anna')));
  });

  it('nobody can give themselves more access or switch company', async () => {
    const me = doc(as('anna'), 'users', 'anna');
    await assertSucceeds(updateDoc(me, { displayName: 'Anna K.' }));
    await assertFails(updateDoc(me, { permissions: { users: 'admin' } }));
    await assertFails(updateDoc(me, { roles: ['superadmin'] }));
    await assertFails(updateDoc(me, { companyId: OTHER }));
    await assertFails(updateDoc(doc(as('b2b'), 'users', 'b2b'), { b2bMerchantId: null }));
  });

  it('a user admin manages colleagues of the own company only', async () => {
    await assertSucceeds(updateDoc(doc(as('ben'), 'users', 'anna'), { permissions: { products: 'user' } }));
    await assertFails(updateDoc(doc(as('ben'), 'users', 'anna'), { companyId: OTHER }));
    await assertFails(updateDoc(doc(as('ben'), 'users', 'olga'), { isActive: false }));
    await assertFails(deleteDoc(doc(as('ben'), 'users', 'olga')));
    await assertFails(updateDoc(doc(as('olga'), 'users', 'anna'), { isActive: false }));
  });

  it('a user admin assigns roles, but never the platform-admin role', async () => {
    await assertSucceeds(updateDoc(doc(as('ben'), 'users', 'anna'), { roles: ['salesrep'] }));
    await assertSucceeds(updateDoc(doc(as('ben'), 'users', 'anna'), { roles: [] }));
    await assertFails(updateDoc(doc(as('ben'), 'users', 'anna'), { roles: ['salesrep', 'superadmin'] }));
    await assertFails(updateDoc(doc(as('ben'), 'users', 'ben'), { roles: ['superadmin'] }));
    // ...nor take it away from a platform admin of the same company.
    await assertFails(updateDoc(doc(as('ben'), 'users', 'root'), { roles: [] }));
    await assertSucceeds(updateDoc(doc(as('ben'), 'users', 'root'), { roles: ['superadmin', 'salesrep'] }));
    // The platform admin can.
    await assertSucceeds(updateDoc(doc(as('root'), 'users', 'anna'), { roles: ['superadmin'] }));
  });

  it('users are created by the createUser function, not by the browser', async () => {
    await assertFails(setDoc(doc(as('ben'), 'users', 'new-user'), { companyId: KREOLA, roles: [] }));
    await assertFails(setDoc(doc(as('ben'), 'users', 'new-user'), { companyId: OTHER, roles: [] }));
  });
});

describe('server-only and unknown collections', () => {
  it('order counters are closed to every client', async () => {
    await assertFails(getDoc(doc(as('root'), 'counters', 'salesOrders')));
    await assertFails(setDoc(doc(as('anna'), 'counters', 'salesOrders'), { currentValue: 0 }));
  });

  it('a collection not listed in the rules is closed', async () => {
    await assertFails(setDoc(doc(as('anna'), 'somethingNew', 'x'), { companyId: KREOLA }));
    await assertFails(getDoc(doc(as('root'), 'somethingNew', 'x')));
  });
});
