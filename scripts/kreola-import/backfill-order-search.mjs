// Sets searchKeys on every sales order (the guest name and file ref searches of the list query them).
//   node scripts/kreola-import/backfill-order-search.mjs --project kreola-tops-new          (dry run: counts only)
//   node scripts/kreola-import/backfill-order-search.mjs --project kreola-tops-new --yes    (writes)
// Only writes orders whose keys are missing or out of date; touches no other field.
import { admin } from './lib.mjs';
import { searchKeys } from './search-keys.mjs';

const arg = (name) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : null);
const project = arg('project') || 'kreola-tops-new';
const write = process.argv.includes('--yes');

admin.initializeApp({ projectId: project });
const db = admin.firestore();

const snap = await db.collection('sales-orders').get();
const same = (a = [], b = []) => a.length === b.length && a.every((k, i) => k === b[i]);
const todo = snap.docs.filter((d) => !same(d.get('searchKeys'), searchKeys(d.get('guestName'), d.get('fileRef'))));
console.log(`${project}: ${snap.size} sales orders, ${todo.length} need searchKeys`);

if (write && todo.length) {
  const writer = db.bulkWriter();
  for (const d of todo) writer.update(d.ref, { searchKeys: searchKeys(d.get('guestName'), d.get('fileRef')) });
  await writer.close();
  console.log(`updated ${todo.length}`);
} else if (!write) {
  console.log('dry run: add --yes to write');
}
