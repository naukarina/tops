// Fails when core code imports from src/app/extensions.
// Core must work the same with every extension switched off; only the
// composition roots (app.config.ts, app.routes.ts) may import extensions.
//
// Usage: npm run check:boundaries
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = join(process.cwd(), 'src', 'app');
const extensionsDir = join(root, 'extensions');
const allowed = new Set([join(root, 'app.config.ts'), join(root, 'app.routes.ts')]);
const importPattern = /(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (path !== extensionsDir) yield* files(path);
    } else if (path.endsWith('.ts')) {
      yield path;
    }
  }
}

const violations = [];
for (const file of files(root)) {
  if (allowed.has(file)) continue;
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(importPattern)) {
    const spec = match[1] ?? match[2];
    if (/(^|\/)extensions(\/|$)/.test(spec) || spec.startsWith('@extensions')) {
      const line = source.slice(0, match.index).split('\n').length;
      violations.push(`${relative(process.cwd(), file).split(sep).join('/')}:${line}  imports '${spec}'`);
    }
  }
}

if (violations.length > 0) {
  console.error('Core code must not import from src/app/extensions:\n  ' + violations.join('\n  '));
  process.exit(1);
}
console.log('Extension boundaries OK.');
