#!/usr/bin/env node
// IDX-1175 (polish P0, POLISH-SPEC R6 icons, R12 focus): checks icon sizing and the icon stroke rule.
//   node scripts/lint/icons.mjs [root] [--strict] [--list]
// 1. ERROR (always, exit 1): apps/renderer/src/styles.css must carry the `svg.lucide` stroke rule (1.5px + non-scaling-stroke).
// 2. WARN: a lucide icon sized with anything but size-icon | size-icon-sm | size-icon-status | size-icon-lg (a `size={n}` prop, h-/w-, size-4 ...),
//    including the `[&_svg]:size-x` form on a parent. `--strict` turns the warnings into exit 1 (once every polish lane has merged).
// 3. WARN: an <IconButton> that is neither inside a <Tooltip> nor carries a `label` without a native `title`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const STRICT = args.includes('--strict');
const LIST = args.includes('--list');
const here = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = resolve(args.find((a) => !a.startsWith('--')) ?? here);
const DIRS = ['apps/renderer/src', 'apps/phone/src'];
const OK_SIZE = new Set(['icon', 'icon-sm', 'icon-status', 'icon-lg']);

const errors = [];
const warns = [];

// 1. the stroke rule
const css = join(ROOT, 'apps/renderer/src/styles.css');
if (!existsSync(css)) errors.push('apps/renderer/src/styles.css is missing');
else {
  const text = readFileSync(css, 'utf8');
  if (!/svg\.lucide\s*\{[^}]*stroke-width:\s*(?:1\.5px|calc\(\s*var\(--idx-size-hairline\)\s*\*\s*1\.5\s*\))/.test(text)) errors.push('styles.css: `svg.lucide { stroke-width: calc(var(--idx-size-hairline) * 1.5) }` rule is missing');
  if (!/svg\.lucide[^{]*\{[^}]*vector-effect:\s*non-scaling-stroke/.test(text)) errors.push('styles.css: the `svg.lucide ... { vector-effect: non-scaling-stroke }` rule is missing');
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.tsx$/.test(n) && !/\.(test|spec)\.tsx$/.test(n)) yield p;
  }
}

/** The text of a JSX opening tag starting at `from` (just after `<Name`), balancing {} and quotes. Returns [text, end]. */
function openingTag(src, from) {
  let depth = 0; let q = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0 && src[i - 1] !== '=') return [src.slice(from, i), i];
  }
  return [src.slice(from), src.length];
}
const strings = (text) => [...text.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;

let files = 0; let icons = 0; let iconButtons = 0; let inTooltip = 0; let labelOnly = 0;
for (const d of DIRS) {
  for (const file of walk(join(ROOT, d))) {
    files++;
    const rel = relative(ROOT, file);
    const src = readFileSync(file, 'utf8');
    // names imported from lucide-react (aliases too), plus the conventional `Icon` prop component
    const names = new Set(['Icon']);
    for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'lucide-react'/g)) {
      for (const part of m[1].split(',')) { const t = part.trim().replace(/^type\s+/, ''); if (!t) continue; names.add(t.split(/\s+as\s+/).pop().trim()); }
    }
    // 2. icon sizes
    if (names.size > 1 || /size-icon|\[&_svg/.test(src)) {
      const tagRe = new RegExp(`<(${[...names].join('|')})(?=[\\s/>])`, 'g');
      for (const m of src.matchAll(tagRe)) {
        icons++;
        const [attrs] = openingTag(src, m.index + m[0].length);
        const bad = [];
        if (/\bsize=\{/.test(attrs) || /\bsize="\d/.test(attrs)) bad.push('size prop');
        for (const s of strings(attrs)) for (const tok of s.split(/\s+/)) {
          const t = tok.replace(/^(?:[a-z0-9-]+:)*!?/, '').replace(/!$/, '');
          const sm = /^(?:size|h|w)-(.+)$/.exec(t);
          if (!sm) continue;
          if (/^size-/.test(t) && OK_SIZE.has(sm[1])) continue;
          if (/^(?:h|w)-/.test(t) && /^(?:auto|full|screen|fit|min|max|\d+\/\d+)$/.test(sm[1])) continue;
          bad.push(t);
        }
        for (const b of new Set(bad)) warns.push({ rule: 'icon-size', rel, line: lineOf(src, m.index), tok: `<${m[1]}> ${b}` });
      }
    }
    // a parent that sizes every svg inside it
    src.split('\n').forEach((ln, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(ln)) return;
      for (const m of ln.matchAll(/\[&_svg(?::not\([^)]*\))?\]:(?:[a-z-]+:)*!?size-([\w.\/-]+)/g)) {
        if (!OK_SIZE.has(m[1].replace(/!$/, ''))) warns.push({ rule: 'icon-size', rel, line: i + 1, tok: `[&_svg]:size-${m[1]}` });
      }
    });
    // 3. IconButton must be in a Tooltip or carry a label without a native title
    for (const m of src.matchAll(/<IconButton(?=[\s/>])/g)) {
      iconButtons++;
      const [attrs] = openingTag(src, m.index + m[0].length);
      const before = src.slice(0, m.index);
      const open = (before.match(/<Tooltip(?=[\s>])/g) ?? []).length - (before.match(/<\/Tooltip>/g) ?? []).length;
      const wrapped = open > 0;
      const hasLabel = /\blabel=/.test(attrs) || /\{\.\.\./.test(attrs);
      const hasTitle = /\btitle=/.test(attrs);
      if (wrapped) inTooltip++;
      else if (hasLabel && !hasTitle) labelOnly++;
      else warns.push({ rule: 'iconbutton-label', rel, line: lineOf(src, m.index), tok: hasTitle ? '<IconButton> with a native title and no Tooltip' : '<IconButton> with no label and no Tooltip' });
    }
  }
}

console.log(`icons: root ${ROOT}; ${files} files scanned; ${icons} lucide icons; ${iconButtons} IconButtons (${inTooltip} in a Tooltip, ${labelOnly} label only)`);
for (const e of errors) console.log(`ERROR  ${e}`);
if (!errors.length) console.log('OK     styles.css has the svg.lucide stroke rule (1.5 x hairline, non-scaling)');
for (const rule of ['icon-size', 'iconbutton-label']) console.log(`  ${String(warns.filter((w) => w.rule === rule).length).padStart(5)}  ${rule}`);
const per = new Map(); for (const w of warns) per.set(w.rel, (per.get(w.rel) ?? 0) + 1);
for (const [f, n] of [...per].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${String(n).padStart(5)}  ${f}`);
if (LIST) for (const w of warns) console.log(`${w.rel}:${w.line}  [${w.rule}] ${w.tok}`);
console.log(`icons TOTAL: ${errors.length} errors, ${warns.length} warnings (${STRICT ? 'strict: warnings fail' : 'warn mode: only errors fail; --strict to fail on warnings'})`);
process.exit(errors.length || (STRICT && warns.length) ? 1 : 0);
