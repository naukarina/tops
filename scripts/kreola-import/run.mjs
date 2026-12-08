// kreola-tops → TOPS import.
//
//   node scripts/kreola-import/run.mjs dry-run --dir <export folder> --company <companyId>
//   node scripts/kreola-import/run.mjs reset   --project kreola-tops-new --yes
//   node scripts/kreola-import/run.mjs import  --dir <export folder> --company <companyId> --project kreola-tops-new --yes
//
// Add --emulator to work against the local Firestore emulator (localhost:8080).
// Credentials: Google application-default credentials (gcloud auth application-default login).
import fs from 'node:fs';
import path from 'node:path';
import { admin, clean, isoDay, loadExport } from './lib.mjs';
import { mapAll } from './map.mjs';

/** Collections the reset empties. Kept: companies, users, features, flights, extAtsCatalog. */
export const DATA_COLLECTIONS = [
  'partners', 'vehicle-categories', 'items', 'products', 'pricelists', 'guests', 'vehicles', 'drivers', 'guides',
  'currencies', 'sales-orders', 'reservations', 'payments', 'credit-notes', 'group-invoices', 'purchase-orders',
  'expenses', 'remittances', 'trips', 'accommodations',
];
/** Import order: what is referenced first. */
const ORDER = [
  'currencies', 'partners', 'vehicle-categories', 'items', 'products', 'pricelists', 'vehicles', 'drivers', 'guides', 'guests',
  'sales-orders', 'reservations', 'trips', 'credit-notes', 'group-invoices', 'payments', 'remittances', 'purchase-orders',
];

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i > 0 ? args[i + 1] : undefined;
};
const flag = (name) => args.includes(`--${name}`);

if (flag('emulator')) process.env.FIRESTORE_EMULATOR_HOST = 'localhost:8080';
const project = opt('project') ?? 'kreola-tops-new';

async function main() {
  if (!['dry-run', 'reset', 'import'].includes(cmd)) {
    console.log('Commands: dry-run | reset | import (see the top of this file)');
    process.exit(1);
  }
  admin.initializeApp({ projectId: project });
  const db = admin.firestore();
  const where = flag('emulator') ? 'the EMULATOR' : `project ${project}`;

  if (cmd === 'reset') {
    if (!flag('yes')) throw new Error('reset deletes data: add --yes');
    console.log(`Resetting ${where}: ${DATA_COLLECTIONS.join(', ')} and the companies' counters`);
    for (const c of DATA_COLLECTIONS) {
      const before = (await db.collection(c).count().get()).data().count;
      await db.recursiveDelete(db.collection(c));
      console.log(`  ${c}: ${before} deleted`);
    }
    for (const co of (await db.collection('companies').get()).docs) {
      await db.recursiveDelete(co.ref.collection('counters'));
    }
    console.log('Done.');
    return;
  }

  const dir = opt('dir');
  const companyId = opt('company');
  if (!dir || !companyId) throw new Error('--dir and --company are required');
  const company = await db.collection('companies').doc(companyId).get();
  if (!company.exists) throw new Error(`Company ${companyId} not found in ${where}`);

  const topsUidByEmail = new Map();
  for (const u of (await db.collection('users').get()).docs) if (u.get('email')) topsUidByEmail.set(String(u.get('email')).toLowerCase(), u.id);

  console.log(`Reading ${dir}...`);
  const data = loadExport(dir);
  console.log(Object.entries(data).map(([k, v]) => `  ${k}: ${v.length}`).join('\n'));
  const { docs, report } = mapAll(data, {
    company: { id: companyId, name: company.get('name') },
    today: isoDay(new Date()),
    topsUidByEmail,
  });
  const reportFile = path.join(dir, `import-report-${cmd}.json`);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log('\nTo import:', report.counts);
  console.log('Skipped:', summarize(report.skipped));
  console.log('Warnings:', summarize(report.warnings));
  console.log('Counters after import:', report.counters);
  console.log(`Full report: ${reportFile}`);
  if (cmd === 'dry-run') return;

  if (!flag('yes')) throw new Error('import writes data: add --yes');
  console.log(`\nWriting to ${where}...`);
  const writer = db.bulkWriter();
  let failed = 0;
  writer.onWriteError((e) => {
    if (e.failedAttempts < 3) return true;
    failed++;
    if (failed <= 10) console.error(`  failed ${e.documentRef.path}: ${e.message}`);
    return false;
  });
  for (const c of ORDER) {
    for (const { id, data: d } of docs[c] ?? []) writer.set(db.collection(c).doc(id), clean(d));
    await writer.flush();
    console.log(`  ${c}: ${(docs[c] ?? []).length}`);
  }
  await writer.close();

  // Numbers continue after the highest imported one (see docs, §5).
  for (const [name, value] of Object.entries(report.counters)) {
    await db.doc(`companies/${companyId}/counters/${name}`).set({ currentValue: value, seededFrom: 'kreola-import', seededAt: new Date() });
  }
  console.log(`Counters set: ${JSON.stringify(report.counters)}. Failed writes: ${failed}.`);
}

function summarize(byColl) {
  const out = {};
  for (const [c, reasons] of Object.entries(byColl)) for (const [r, v] of Object.entries(reasons)) out[`${c}: ${r}`] = v.count;
  return out;
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
