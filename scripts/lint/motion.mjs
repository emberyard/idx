#!/usr/bin/env node
// IDX-1181 (polish P6, POLISH-SPEC 1b.5 check 1): every duration and curve comes from the tokens, and no control uses opacity or a ring for a state.
//   node scripts/lint/motion.mjs [root] [--list]
// Exit 1 on any hit that is not in scripts/lint/motion.allow.json: [{ "path": "apps/x/y.tsx" | "apps/x/*", "rule": "<rule id>", "reason": "why" }].
// Rules (apps/renderer/src, .ts .tsx .css, tests and comments excluded; packages/tokens is the one place values live):
//   cubic-bezier      a `cubic-bezier(` curve
//   named-ease        `ease`, `ease-in`, `ease-out`, `ease-in-out` as a CSS value (use var(--ease-*))
//   literal-duration  a duration literal (`180ms`, `0.2s`, `duration-150`) on a transition, animation or duration line
//   layout-transition `transition` naming width, height, left, top, flex or margin (only opacity and transform animate)
//   waapi-duration    an `.animate(` call whose `duration` is not read from the motion tokens
//   focus-ring-2      `focus-visible:ring-2` (the one ring is `focus-ring` / `focus-ring-inset` / `focus-ring-within`)
//   press-opacity     `active:opacity-*` (pressed is a fill step, never an opacity change)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const LIST = args.includes('--list');
const here = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = resolve(args.find((a) => !a.startsWith('--')) ?? here);
const SRC = join(ROOT, 'apps/renderer/src');
const allowFile = join(ROOT, 'scripts/lint/motion.allow.json');
const allow = existsSync(allowFile) ? JSON.parse(readFileSync(allowFile, 'utf8')) : [];

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(tsx?|css)$/.test(n) && !/\.(test|spec)\.tsx?$/.test(n) && !/\.d\.ts$/.test(n)) yield p;
  }
}
const isAllowed = (rel, rule) => allow.some((a) => a.rule === rule && (a.path.endsWith('*') ? rel.startsWith(a.path.slice(0, -1)) : rel === a.path));

const hits = [];
const hit = (rel, line, rule, text) => { if (!isAllowed(rel, rule)) hits.push({ rel, line, rule, text: text.trim().slice(0, 140) }); };

for (const file of walk(SRC)) {
  const rel = relative(ROOT, file);
  const lines = readFileSync(file, 'utf8').split('\n');
  let inBlock = false;
  lines.forEach((raw, i) => {
    let l = raw;
    // comments are not code: drop /* ... */ spans, // tails and whole comment lines
    if (inBlock) { const end = l.indexOf('*/'); if (end < 0) return; l = l.slice(end + 2); inBlock = false; }
    l = l.replace(/\/\*.*?\*\//g, '');
    const open = l.indexOf('/*'); if (open >= 0) { l = l.slice(0, open); inBlock = true; }
    if (/^\s*(\/\/|\*)/.test(l)) return;
    l = l.replace(/(^|[^:])\/\/.*$/, '$1');
    const n = i + 1;
    if (/cubic-bezier\(/.test(l)) hit(rel, n, 'cubic-bezier', raw);
    if (/(?<![\w.$-])ease(?:-in|-out|-in-out)?(?=['"`;,)\s])(?!\s*[:=(])/.test(l.replace(/var\([^)]*\)/g, '')) && /['"`]/.test(l) && /(transition|animation|easing|timing)/.test(l)) hit(rel, n, 'named-ease', raw);
    if (/(?:transition|animation|duration|animate\()/.test(l) && /(?<![\w.-])(?:\d+\.?\d*|\.\d+)m?s(?![\w-])/.test(l.replace(/var\([^)]*\)/g, '')) && !/formatDuration|UNITS\./.test(l)) hit(rel, n, 'literal-duration', raw);
    if (/duration-(?:\d|\[)/.test(l)) hit(rel, n, 'literal-duration', raw);
    if (/transition[:=][^;\n]*\b(?:width|height|left|top|flex|margin)\b/.test(l)) hit(rel, n, 'layout-transition', raw);
    if (/\.animate\(/.test(l)) {
      const ctx = lines.slice(i, i + 4).join(' ');
      const m = ctx.match(/duration:\s*([^,}]+)/);
      if (m && !/motion\b|ms\(|^\s*duration\s*$|Number\.parseFloat\(motion/.test(m[1])) hit(rel, n, 'waapi-duration', raw);
    }
    if (rel.endsWith('.tsx') && /focus-visible:ring-2/.test(l)) hit(rel, n, 'focus-ring-2', raw);
    if (rel.endsWith('.tsx') && /(?<![\w-])active:opacity-/.test(l)) hit(rel, n, 'press-opacity', raw);
  });
}

const byRule = {};
for (const h of hits) byRule[h.rel + ' ' + h.rule] = (byRule[h.rel + ' ' + h.rule] ?? 0) + 1;
if (LIST || hits.length) for (const h of hits) console.log(`${h.rel}:${h.line}  [${h.rule}]  ${h.text}`);
console.log(`motion lint: ${hits.length} hit(s) outside the allow list (${allow.length} allowed entries)`);
process.exit(hits.length ? 1 : 0);
