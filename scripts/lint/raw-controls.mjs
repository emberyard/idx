/**
 * The kit is the only way to draw a control. Fails when apps/renderer/src or apps/phone/src
 * use a raw radio, checkbox, date, time, range, select, details, summary, or button outside the kit folder.
 * A leftover is one kind in one file, with a count and a reason. A higher count fails. A lower count is stale.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';

const root = new URL('../..', import.meta.url).pathname;
const scan = createRequire(import.meta.url)('./kit-scan.cjs');
const allow = JSON.parse(readFileSync(new URL('./raw-controls.allow.json', import.meta.url), 'utf8'));

const roots = ['apps/renderer/src', 'apps/phone/src'];
const kit = (rel) => rel.startsWith('apps/renderer/src/ui/') || rel.startsWith('apps/phone/src/kit/');
const skipFile = (rel) => kit(rel) || /\.(test|spec)\.tsx?$/.test(rel) || rel.endsWith('.d.ts');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const strValue = (v) => (v === undefined ? '' : /^["'](.*)["']$/s.exec(v)?.[1] ?? '');
const TYPES = /^(radio|checkbox|date|datetime-local|time|range)$/;

function hitsIn(src) {
  const hits = [];
  for (const el of scan.elements(src)) {
    const attrs = scan.attributes(el.attrs);
    if (el.name === 'input') {
      const t = strValue(attrs.type);
      const expr = attrs.type ?? '';
      if (TYPES.test(t) || /radio|checkbox|datetime-local|\bdate\b|\btime\b|\brange\b/.test(expr)) hits.push({ line: el.line, what: `input type=${t || expr}` });
    } else if (el.name === 'select') hits.push({ line: el.line, what: 'select' });
    else if (el.name === 'details') hits.push({ line: el.line, what: 'details' });
    else if (el.name === 'summary') hits.push({ line: el.line, what: 'summary' });
    else if (el.name === 'button') hits.push({ line: el.line, what: 'button' });
  }
  return hits;
}

const counts = new Map();
for (const dir of roots) {
  for (const file of walk(join(root, dir))) {
    const rel = relative(root, file).split(sep).join('/');
    if (skipFile(rel)) continue;
    const found = hitsIn(readFileSync(file, 'utf8'));
    for (const h of found) {
      const key = `${rel}\0${h.what}`;
      const row = counts.get(key) ?? { path: rel, what: h.what, n: 0, line: h.line };
      row.n += 1;
      counts.set(key, row);
    }
  }
}

const reasons = allow.filter((e) => !e.reason || !String(e.reason).trim() || !e.what || typeof e.count !== 'number' || e.path.includes('*'));
if (reasons.length) {
  console.error('raw-controls.allow.json entries need a path, a kind, a count and a reason (no whole-file globs):');
  for (const e of reasons) console.error(`  ${e.path ?? '(no path)'} ${e.what ?? ''}`);
  process.exit(1);
}

const violations = [];
const seen = new Set();
for (const e of allow) {
  const key = `${e.path}\0${e.what}`;
  if (seen.has(key)) violations.push(`${e.path} ${e.what}: listed twice`);
  seen.add(key);
  const got = counts.get(key)?.n ?? 0;
  if (got !== e.count) violations.push(`${e.path} ${e.what}: ${got} in the tree, allow list says ${e.count}${got < e.count ? ' (stale)' : ''}`);
}
for (const row of counts.values()) {
  const key = `${row.path}\0${row.what}`;
  if (!seen.has(key)) violations.push(`${row.path}:${row.line} ${row.what} x${row.n} is not on the allow list`);
}

if (violations.length) {
  console.error(`raw controls outside the kit (${violations.length}). Use the kit, or add a reason to scripts/lint/raw-controls.allow.json.`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log('raw controls: kit holds every control that is not on the allow list');
