// Sets hotelInfo.zone (Kreola's hotel region, e.g. "North 5") on the imported hotels,
// for the partner API endpoints. Run once after an import made before map.mjs kept it.
//   node scripts/kreola-import/backfill-hotel-zone.mjs --dir <export folder> --project kreola-tops-new [--yes]
import { admin, loadExport, str } from './lib.mjs';

const arg = (n) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : null);
const project = arg('project') || 'kreola-tops-new';
const write = process.argv.includes('--yes');
admin.initializeApp({ projectId: project });
const db = admin.firestore();

const hotels = loadExport(arg('dir')).hotels ?? [];
const refs = hotels.map((h) => db.collection('partners').doc(h._id));
const snaps = refs.length ? await db.getAll(...refs) : [];
const todo = [];
snaps.forEach((s, i) => {
  const zone = str(hotels[i].region);
  if (s.exists && s.get('type') === 'HOTEL' && (s.get('hotelInfo.zone') ?? null) !== zone) todo.push([s.ref, zone]);
});
console.log(`${project}: ${hotels.length} hotels in the export, ${snaps.filter((s) => s.exists).length} found, ${todo.length} need a zone`);
if (write) {
  const writer = db.bulkWriter();
  for (const [ref, zone] of todo) writer.update(ref, { 'hotelInfo.zone': zone });
  await writer.close();
  console.log(`updated ${todo.length}`);
} else console.log('dry run: add --yes to write');
