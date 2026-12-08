// Sets searchKeys on every guest (the sales-order guest search queries them).
//   node scripts/kreola-import/backfill-guest-search.mjs --project kreola-tops-new          (dry run: counts only)
//   node scripts/kreola-import/backfill-guest-search.mjs --project kreola-tops-new --yes    (writes)
// Only writes guests whose keys are missing or out of date; touches no other field.
import { admin } from './lib.mjs';
import { searchKeys } from './search-keys.mjs';

const arg = (name) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : null);
const project = arg('project') || 'kreola-tops-new';
const write = process.argv.includes('--yes');

admin.initializeApp({ projectId: project });
const db = admin.firestore();

const snap = await db.collection('guests').get();
const same = (a = [], b = []) => a.length === b.length && a.every((k, i) => k === b[i]);
const todo = snap.docs.filter((d) => !same(d.get('searchKeys'), searchKeys(d.get('name'), d.get('fileRef'))));
console.log(`${project}: ${snap.size} guests, ${todo.length} need searchKeys`);

if (write && todo.length) {
  const writer = db.bulkWriter();
  for (const d of todo) writer.update(d.ref, { searchKeys: searchKeys(d.get('name'), d.get('fileRef')) });
  await writer.close();
  console.log(`updated ${todo.length}`);
} else if (!write) {
  console.log('dry run: add --yes to write');
}
