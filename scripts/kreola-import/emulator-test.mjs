// Run inside `firebase emulators:exec --only firestore --project demo-kreola-import`:
// seeds the company, imports the export folder, then checks the links.
import { execFileSync } from 'node:child_process';
import { admin } from './lib.mjs';

const dir = process.argv[2] ?? 'C:/Users/nauka/Desktop/export';
const company = 'Vmbixh6HJXv84TG8XrMk';
process.env.FIRESTORE_EMULATOR_HOST = 'localhost:8080';
admin.initializeApp({ projectId: 'demo-kreola-import' });
await admin.firestore().doc(`companies/${company}`).set({ name: 'KREOLA', type: 'DMC' });
await admin.app().delete();

const node = (script, ...args) =>
  execFileSync(process.execPath, ['--max-old-space-size=12288', `scripts/kreola-import/${script}`, ...args], { stdio: 'inherit' });
node('run.mjs', 'import', '--emulator', '--project', 'demo-kreola-import', '--dir', dir, '--company', company, '--yes');
node('verify.mjs', '--emulator', '--project', 'demo-kreola-import');
