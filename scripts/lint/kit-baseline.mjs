#!/usr/bin/env node
// ticket 1164 (wave 3, lane K0): writes the kit-guard baselines from today's counts, and only ever LOWERS them.
//   node scripts/lint/kit-baseline.mjs [desktop|phone|native|all] [--init] [--check]
//
//   desktop  apps/renderer/src/ui/kit-baseline/<top folder>.json   { "<file>": { "<rule>": n } }   (one file per folder, so lanes edit disjoint files)
//   phone    apps/phone/src/kit/kit-baseline.json
//   native   apps/mobile/test/kit-baseline.json
//
// Default run: every number already in a baseline becomes min(old, now); a file or rule that is not listed yet is NOT added (that is a new violation: fix it,
// do not baseline it); an entry whose file is gone or whose count is now zero is dropped. `--init` writes today's counts for what is not listed (first run, or
// a surface that gained a rule). `--check` writes nothing and exits 1 if a baseline could be lowered (a stale entry) or is exceeded. Prints totals per rule.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const scan = require('./kit-scan.cjs');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const INIT = args.includes('--init');
const CHECK = args.includes('--check');
const which = args.find((a) => !a.startsWith('--')) ?? 'all';

const DESKTOP_DIR = join(root, 'apps/renderer/src/ui/kit-baseline');
const FILES = { phone: join(root, 'apps/phone/src/kit/kit-baseline.json'), native: join(root, 'apps/mobile/test/kit-baseline.json') };
const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback);
const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, Object.fromEntries(Object.keys(o[k]).sort().map((r) => [r, o[k][r]]))]));
const totals = (tree) => { const t = {}; for (const c of Object.values(tree)) for (const [r, n] of Object.entries(c)) t[r] = (t[r] ?? 0) + n; return t; };

/** `old` (file -> rule -> n) lowered to what `now` allows. */
function lower(old, now) {
  const next = {};
  const warnings = [];
  for (const [file, counts] of Object.entries(now)) {
    const was = old[file];
    for (const [rule, n] of Object.entries(counts)) {
      if (was?.[rule] === undefined) {
        if (INIT) (next[file] ??= {})[rule] = n;
        else warnings.push(`NEW ${file} ${rule} x${n} (not baselined: fix it)`);
      } else if (n > was[rule]) { (next[file] ??= {})[rule] = was[rule]; warnings.push(`OVER ${file} ${rule}: ${n} > baseline ${was[rule]} (the guard test fails until it is back down)`); }
      else (next[file] ??= {})[rule] = n;
    }
  }
  return { next, warnings };
}
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

let failed = false;
function report(name, before, after, warnings) {
  const b = totals(before);
  const a = totals(after);
  const rules = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort();
  console.log(`\n${name}: ${rules.map((r) => `${r} ${b[r] ?? 0} -> ${a[r] ?? 0}`).join(', ') || 'nothing baselined'}`);
  for (const w of warnings) console.log(`  ${w}`);
  if (warnings.length) failed = true;
}

function desktop() {
  const exempt = readJson(join(DESKTOP_DIR, '_exempt.json'), []);
  const now = scan.applyExempt(scan.scanTree(root, 'desktop'), exempt);
  const old = {};
  if (existsSync(DESKTOP_DIR)) for (const n of readdirSync(DESKTOP_DIR)) if (n.endsWith('.json') && n !== '_exempt.json') Object.assign(old, readJson(join(DESKTOP_DIR, n), {}));
  const { next, warnings } = lower(old, now);
  report('desktop', old, next, warnings);
  if (CHECK) { if (!same(old, next)) { failed = true; console.log('  a baseline can be lowered: run node scripts/lint/kit-baseline.mjs desktop'); } return; }
  const byFolder = {};
  for (const [file, counts] of Object.entries(next)) (byFolder[scan.desktopFolder(file)] ??= {})[file] = counts;
  mkdirSync(DESKTOP_DIR, { recursive: true });
  for (const n of existsSync(DESKTOP_DIR) ? readdirSync(DESKTOP_DIR) : []) if (n.endsWith('.json') && n !== '_exempt.json' && !byFolder[n.slice(0, -5)]) rmSync(join(DESKTOP_DIR, n));
  for (const [folder, tree] of Object.entries(byFolder)) writeFileSync(join(DESKTOP_DIR, `${folder}.json`), `${JSON.stringify(sorted(tree), null, 2)}\n`);
}
function single(surface) {
  const now = scan.scanTree(root, surface);
  const old = readJson(FILES[surface], {});
  const { next, warnings } = lower(old, now);
  report(surface, old, next, warnings);
  if (CHECK) { if (!same(old, next)) { failed = true; console.log(`  a baseline can be lowered: run node scripts/lint/kit-baseline.mjs ${surface}`); } return; }
  mkdirSync(dirname(FILES[surface]), { recursive: true });
  writeFileSync(FILES[surface], `${JSON.stringify(sorted(next), null, 2)}\n`);
}

if (which === 'all' || which === 'desktop') desktop();
if (which === 'all' || which === 'phone') single('phone');
if (which === 'all' || which === 'native') single('native');
if (failed && CHECK) process.exit(1);
