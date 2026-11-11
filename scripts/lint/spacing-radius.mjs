#!/usr/bin/env node
// IDX-1175 (polish P0, POLISH-SPEC R1 spacing, R4 radius, R7 states): scans the class strings in apps/renderer/src and apps/phone/src.
//   node scripts/lint/spacing-radius.mjs [root] [--strict] [--list]
// WARN mode (default): prints totals per rule and the 20 worst files, exits 0. `--strict` exits 1 on any violation (switch it on once every
// polish lane has merged). `--list` prints every hit. `root` defaults to the repo this script lives in (pass another worktree to compare).
// Exceptions live in scripts/lint/spacing-radius.allow.json: [{ "path": "apps/x/y.tsx" | "apps/x/*", "pattern": "<regex on the class>", "reason": "why" }].
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const STRICT = args.includes('--strict');
const LIST = args.includes('--list');
const here = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = resolve(args.find((a) => !a.startsWith('--')) ?? here);
const DIRS = ['apps/renderer/src', 'apps/phone/src'];
const SHADOW_FILES = ['ui/Dialog.tsx', 'ui/DropdownMenu.tsx', 'ui/Toast.tsx', 'ui/Tooltip.tsx', 'ui/Listbox.tsx'];

// A class starts after a quote, space, backtick, variant colon, paren or bracket, and ends before a quote, space, backtick, paren or end.
const B = '(?<=^|[\\s"\'`:!(\\[{,])';
const E = '(?=$|[\\s"\'`)\\]},!;])';
const SPACING_PROPS = '(?:p[xytblrse]?|m[xytblrse]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|top|right|bottom|left|start|end)';
const RULES = {
  'spacing-step': new RegExp(`${B}!?-?${SPACING_PROPS}-(?:2\\.5|3\\.5|7|8\\.5|9|10|11)!?${E}`, 'g'),
  'spacing-arbitrary': new RegExp(`${B}!?-?${SPACING_PROPS}-\\[-?\\d+(?:\\.\\d+)?px\\]!?${E}`, 'g'),
  'radius-scale': new RegExp(`${B}!?rounded(?:-(?:[trbl]|tl|tr|bl|br|s|e|ss|se|es|ee))?(?:-(?:2xl|3xl|code|\\[\\d+(?:\\.\\d+)?(?:px|rem)\\])|)!?${E}`, 'g'),
  'radius-none': new RegExp(`${B}!?rounded(?:-(?:[trbl]|tl|tr|bl|br|s|e))?-none!?${E}`, 'g'),
  'shadow-none': new RegExp(`${B}!?shadow-none!?${E}`, 'g'),
};
const RULE_HELP = {
  'spacing-step': 'spacing step outside 0 0.5 1 1.5 2 3 4 5 6 8 12 16 (R1)',
  'spacing-arbitrary': 'arbitrary [Npx] spacing (R1)',
  'radius-scale': 'radius outside xs sm md control lg xl full (R4): bare rounded, 2xl, 3xl, code, [Npx]',
  'radius-none': 'rounded-none on a surface (R4)',
  'shadow-none': 'shadow-none on an overlay (Dialog, DropdownMenu, Toast, Tooltip, Listbox) (R4/R7)',
};
// radius-scale also matches the bare "rounded" family; the 2xl/3xl/code/[px] forms and the bare forms are the only things it should report.
const BARE_OK = (tok) => /-(?:2xl|3xl|code|\[)/.test(tok) || /^!?rounded(?:-(?:[trbl]|tl|tr|bl|br|s|e|ss|se|es|ee))?!?$/.test(tok);

const allowFile = join(ROOT, 'scripts/lint/spacing-radius.allow.json');
const allowPath = existsSync(allowFile) ? allowFile : join(here, 'scripts/lint/spacing-radius.allow.json');
let ALLOW = [];
if (existsSync(allowPath)) {
  try { ALLOW = JSON.parse(readFileSync(allowPath, 'utf8')); } catch (e) { console.error(`bad allow-list ${allowPath}: ${e.message}`); process.exit(2); }
  const bad = ALLOW.filter((a) => !a || typeof a.path !== 'string' || typeof a.pattern !== 'string' || !a.reason);
  if (bad.length) { console.error('allow-list entries need path + pattern + reason'); process.exit(2); }
}
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
const allowed = (rel, tok) => ALLOW.some((a) => globRe(a.path).test(rel) && new RegExp(a.pattern).test(tok));

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist') continue;
    const p = join(dir, n);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.(ts|tsx)$/.test(n) && !n.endsWith('.d.ts')) yield p;
  }
}

const hits = [];
let scanned = 0;
for (const d of DIRS) {
  for (const file of walk(join(ROOT, d))) {
    scanned++;
    const rel = relative(ROOT, file);
    let inBlock = false;
    readFileSync(file, 'utf8').split('\n').forEach((raw, i) => {
      let line = raw;
      if (inBlock) { const e = line.indexOf('*/'); if (e < 0) return; line = line.slice(e + 2); inBlock = false; }
      line = line.replace(/\/\*.*?\*\//g, ' ');
      const o = line.indexOf('/*'); if (o >= 0) { inBlock = true; line = line.slice(0, o); }
      if (/^\s*(\/\/|\*)/.test(line)) return;
      if (!/["'`]/.test(line)) return;
      for (const [rule, re] of Object.entries(RULES)) {
        if (rule === 'shadow-none' && !SHADOW_FILES.some((s) => rel.endsWith(`renderer/src/${s}`))) continue;
        re.lastIndex = 0;
        for (const m of line.matchAll(re)) {
          const tok = m[0];
          if (rule === 'radius-scale' && !BARE_OK(tok)) continue;
          if (rule === 'radius-none' && !/\b(?:bg-|border(?:-[a-z]+)?\b(?!-0))/.test(line)) continue; // only on a surface: a fill or an edge in the same class string
          if (allowed(rel, tok)) continue;
          hits.push({ rule, rel, line: i + 1, tok });
        }
      }
    });
  }
}

const by = (key) => { const m = new Map(); for (const h of hits) m.set(h[key], (m.get(h[key]) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))); };
console.log(`spacing-radius: root ${ROOT}; ${scanned} files scanned; allow-list ${ALLOW.length} entries`);
for (const rule of Object.keys(RULES)) console.log(`  ${String(hits.filter((h) => h.rule === rule).length).padStart(5)}  ${rule}: ${RULE_HELP[rule]}`);
const files = by('rel');
console.log(`top ${Math.min(20, files.length)} of ${files.length} files:`);
for (const [f, n] of files.slice(0, 20)) console.log(`  ${String(n).padStart(5)}  ${f}`);
const tokens = by('tok').slice(0, 10);
if (tokens.length) console.log(`most common: ${tokens.map(([t, n]) => `${t} x${n}`).join(', ')}`);
if (LIST) for (const h of hits) console.log(`${h.rel}:${h.line}  [${h.rule}] ${h.tok}`);
console.log(`spacing-radius TOTAL: ${hits.length} violations (${STRICT ? 'strict: exit 1 on any' : 'warn mode: exit 0; --strict to fail'})`);
process.exit(STRICT && hits.length ? 1 : 0);
