'use strict';
// ticket 1164 (wave 3, lane K0): the scanner behind the three kit ratchets (apps/renderer/src/ui/kitGuard.test.ts, apps/phone/src/kit/kitGuard.test.ts,
// apps/mobile/test/kitGuard.test.ts) and the baseline writer (scripts/lint/kit-baseline.mjs). Plain CommonJS so vitest, jest and node all load it.
//
// It reads JSX the way the guard needs: every opening element with its name, its attributes (multi-line, nested braces, strings holding `>`), and the
// class strings in `className` (string literals and the literals inside `cn(...)`, ternaries and templates). It does not use the TypeScript compiler API:
// TypeScript 7 (the version this repo pins) no longer exposes `createSourceFile` from its JS entry (its API is the unstable native-process one), so a small
// tolerant reader does the job, and `scanSource` self-tests in the three guard tests prove multi-line JSX is counted right.

/**
 * Reads a source once. `text` is the source with every comment and every regex literal blanked to spaces (same length, newlines kept, strings and templates kept);
 * `inStr[i]` is 1 where character `i` sits inside a string or template literal, so a `<button>` written in a string is not an element.
 */
const STR_AFTER = /^(?:from|return|case|default|else|in|of|typeof|void|yield|await|throw|delete|new|do|extends|import|export|instanceof)$/;
function lex(src) {
  const n = src.length;
  const text = src.split('');
  const inStr = new Uint8Array(n);
  const blank = (from, to) => { for (let k = from; k < to && k < n; k += 1) if (text[k] !== '\n') text[k] = ' '; };
  let i = 0;
  let lastSig = '';
  let prevSig = '';
  let lastWord = '';
  // `<` is never followed by a regex (it opens a closing tag, `</p>`); `>` only in an arrow (`=> /x/`).
  const regexAllowed = () => lastSig === '' || /[(,=:[!&|?{;+\-*%~^]/.test(lastSig) || (lastSig === '>' && prevSig === '=') || /^(?:return|typeof|case|in|of|void|delete|throw|new|else|do)$/.test(lastWord);
  const note = (c) => { if (/[\w$]/.test(c)) lastWord = /[\w$]/.test(lastSig) ? lastWord + c : c; else if (!/\s/.test(c)) lastWord = ''; if (!/\s/.test(c)) { prevSig = lastSig; lastSig = c; } };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') { const j = src.indexOf('\n', i); const e = j < 0 ? n : j; blank(i, e); i = e; continue; }
    if (c === '/' && d === '*') { const j = src.indexOf('*/', i + 2); const e = j < 0 ? n : j + 2; blank(i, e); i = e; continue; }
    // A quote right after an identifier is an apostrophe in JSX text ("Can't"), not a string (`from 'x'` and `return 'x'` are the exceptions).
    const textual = (c === '"' || c === "'") && /[\w$)\]]/.test(lastSig) && !STR_AFTER.test(lastWord);
    if ((c === '"' || c === "'") && !textual) {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      for (let k = i + 1; k < j && k < n; k += 1) inStr[k] = 1;
      i = j + 1; lastSig = c; lastWord = '';
      continue;
    }
    if (c === '`') {
      let j = i + 1;
      let depth = 0;
      while (j < n) {
        const ch = src[j];
        if (ch === '\\') { j += 2; continue; }
        if (depth === 0 && ch === '`') break;
        if (ch === '$' && src[j + 1] === '{') { depth += 1; j += 2; continue; }
        if (depth > 0 && ch === '{') depth += 1;
        else if (depth > 0 && ch === '}') depth -= 1;
        j += 1;
      }
      for (let k = i + 1; k < j && k < n; k += 1) inStr[k] = 1;
      i = j + 1; lastSig = '`'; lastWord = '';
      continue;
    }
    if (c === '/' && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j += 1;
      }
      if (src[j] === '/') {
        j += 1;
        while (j < n && /[a-z]/.test(src[j])) j += 1;
        blank(i, j);
        i = j; lastSig = '/'; lastWord = '';
        continue;
      }
    }
    note(c);
    i += 1;
  }
  return { text: text.join(''), inStr };
}
/** The source with comments and regex literals blanked (see `lex`). */
const stripComments = (src) => lex(src).text;

/** Index just past the balanced `{ ... }` / `( ... )` / `[ ... ]` group that opens at `from`, skipping strings. */
function skipGroup(s, from) {
  const open = s[from];
  const close = open === '{' ? '}' : open === '(' ? ')' : ']';
  let depth = 0;
  let i = from;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") { i += 1; while (i < s.length && s[i] !== c && s[i] !== '\n') i += s[i] === '\\' ? 2 : 1; }
    else if (c === '`') { i += 1; let d = 0; while (i < s.length) { if (s[i] === '\\') { i += 2; continue; } if (d === 0 && s[i] === '`') break; if (s[i] === '$' && s[i + 1] === '{') { d += 1; i += 2; continue; } if (d > 0 && s[i] === '{') d += 1; else if (d > 0 && s[i] === '}') d -= 1; i += 1; } }
    else if (c === open) depth += 1;
    else if (c === close) { depth -= 1; if (depth === 0) return i + 1; }
    i += 1;
  }
  return s.length;
}

const lineOf = (s, idx) => { let n = 1; for (let i = 0; i < idx; i += 1) if (s.charCodeAt(i) === 10) n += 1; return n; };
const PREV_WORDS = /(?:return|default|case|yield|await|else|in|of|typeof|void|and|or)$/;

/** Every JSX opening element: `{ name, attrs (raw text), selfClosing, index, end }`. */
function elements(src) {
  const { text: s, inStr } = lex(src);
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== '<' || inStr[i]) continue;
    const first = s[i + 1];
    if (!first || !/[A-Za-z]/.test(first)) continue;
    // JSX can start after an operator or a bracket or `return`; `a<b` and `Array<T>` follow an identifier or `)`.
    let p = i - 1;
    while (p >= 0 && /\s/.test(s[p])) p -= 1;
    const prev = s[p] ?? '';
    if (/[\w$)\]]/.test(prev)) {
      let w = p;
      while (w >= 0 && /[\w$]/.test(s[w])) w -= 1;
      if (!PREV_WORDS.test(s.slice(w + 1, p + 1))) continue;
    }
    let j = i + 1;
    while (j < s.length && /[\w.:-]/.test(s[j])) j += 1;
    const name = s.slice(i + 1, j);
    // Attributes up to the closing `>`.
    let k = j;
    let ok = false;
    while (k < s.length) {
      const c = s[k];
      if (c === '{') { k = skipGroup(s, k); continue; }
      if (c === '"' || c === "'") { k += 1; while (k < s.length && s[k] !== c) k += s[k] === '\\' ? 2 : 1; k += 1; continue; }
      if (c === '>') { ok = true; break; }
      if (c === ';' || (c === '<' && /[A-Za-z/]/.test(s[k + 1] ?? ''))) break;
      k += 1;
    }
    if (!ok) continue;
    const raw = s.slice(j, k);
    const selfClosing = raw.trimEnd().endsWith('/');
    out.push({ name, attrs: selfClosing ? raw.trimEnd().slice(0, -1) : raw, selfClosing, index: i, end: k + 1, line: lineOf(s, i) });
    i = j; // keep scanning inside the attributes for nested elements (`icon={<X />}`)
  }
  return out;
}

/** `{ attrName: rawValueText }` of one element's attribute text. A value is the quoted string with its quotes, or the `{...}` group with its braces. */
function attributes(raw) {
  const out = {};
  let i = 0;
  while (i < raw.length) {
    const m = /([A-Za-z_][\w:.-]*)/y;
    while (i < raw.length && /\s/.test(raw[i])) i += 1;
    if (raw.startsWith('{...', i) || (raw[i] === '{' && raw.startsWith('...', i + 1))) { i = skipGroup(raw, i); continue; }
    m.lastIndex = i;
    const hit = m.exec(raw);
    if (!hit) { i += 1; continue; }
    const name = hit[1];
    i = m.lastIndex;
    while (i < raw.length && /\s/.test(raw[i])) i += 1;
    if (raw[i] !== '=') { out[name] = 'true'; continue; }
    i += 1;
    while (i < raw.length && /\s/.test(raw[i])) i += 1;
    const c = raw[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < raw.length && raw[j] !== c) j += raw[j] === '\\' ? 2 : 1;
      out[name] = raw.slice(i, j + 1);
      i = j + 1;
    } else if (c === '{') {
      const j = skipGroup(raw, i);
      out[name] = raw.slice(i, j);
      i = j;
    } else { out[name] = ''; i += 1; }
  }
  return out;
}

/** The string literals inside a piece of expression text: quotes, double quotes, and templates (their static text, plus the literals inside their `${...}` parts). */
function literals(text) {
  const out = [];
  const re = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[3] === undefined) { out.push(m[1] ?? m[2] ?? ''); continue; }
    out.push(m[3].replace(/\$\{[^}]*\}/g, ' '));
    for (const inner of m[3].matchAll(/\$\{([^}]*)\}/g)) out.push(...literals(inner[1]));
  }
  return out;
}

/** The class strings of an element: the literals in its `className` (also `class`). */
function classStrings(attrs) {
  const v = attrs.className ?? attrs.class;
  return v === undefined ? [] : literals(v);
}

const strValue = (v) => (v === undefined ? undefined : /^["'](.*)["']$/s.exec(v)?.[1]);
const NAMED_BY_TITLE = new Set(['iframe', 'webview', 'abbr']);
const KIT_WITH_CLASS = new Set(['Button', 'IconButton', 'Input', 'Textarea', 'Select', 'SearchField', 'Card', 'Chip', 'Row', 'Notice', 'Badge', 'Meter', 'Table', 'Switch', 'Check', 'Segmented']);
const OVERRIDE = /(?:^|[\s:!])(?:h-|px-|py-|rounded|bg-|text-(?:xs|sm|base)(?![\w-]))/;

/** Desktop rule counts for one source: `{ rule: n }` (zero rules omitted). */
function scanDesktop(src, { inUi = false } = {}) {
  const counts = {};
  const add = (rule, n = 1) => { if (n > 0) counts[rule] = (counts[rule] ?? 0) + n; };
  const text = stripComments(src);
  const els = elements(src);
  const hasRowOrChip = els.some((e) => e.name === 'Row' || e.name === 'Chip');
  for (const e of els) {
    const a = attributes(e.attrs);
    const role = a.role === undefined ? '' : literals(a.role).join(' ');
    if (e.name === 'button') add('raw-button');
    else if (e.name === 'input') {
      const t = a.type === undefined ? '' : (strValue(a.type) ?? literals(a.type).join(' '));
      if (/hidden|file/.test(t)) { /* not a text field */ } else if (/checkbox|radio/.test(t)) add('raw-check'); else add('raw-input');
    } else if (e.name === 'select') add('raw-select');
    else if (e.name === 'textarea') add('raw-textarea');
    else if (e.name === 'table') add('raw-table');
    else if (e.name === 'progress' || e.name === 'meter') add('hand-meter');
    if (/\b(?:menu|listbox)\b/.test(role)) add('hand-menu');
    if (/\b(?:dialog|alertdialog)\b/.test(role)) add('hand-dialog');
    if (/\btablist\b/.test(role)) add('hand-tablist');
    if (/\b(?:progressbar|meter)\b/.test(role)) add('hand-meter');
    if (['button', 'Button', 'IconButton', 'a'].includes(e.name) && a.title !== undefined) add('title-on-control');
    // ticket 1191: browser hover text on any other element (a span, a cell, a row): the kit tooltip (Tooltip, or Truncate for cut text) says it. An iframe's title is its name.
    else if (/^[a-z]/.test(e.name) && !NAMED_BY_TITLE.has(e.name) && a.title !== undefined) add('native-title');
    if (KIT_WITH_CLASS.has(e.name) && classStrings(a).some((c) => OVERRIDE.test(c))) add('kit-override');
    if ((e.name === 'Button' || e.name === 'IconButton') && a.variant !== undefined) add('deprecated-variant', literals(a.variant).filter((v) => /^(?:outline|ghost-muted|destructive)$/.test(v)).length);
    if (e.name === 'Badge' && a.tone !== undefined) add('deprecated-variant', literals(a.tone).filter((v) => /^(?:success|warning|error)$/.test(v)).length);
    if (e.name === 'Button' && !e.selfClosing && !hasRowOrChip && a.size !== undefined && literals(a.size).includes('xs')) add('xs-outside-row');
    for (const c of classStrings(a)) {
      if (/rounded-(?:lg|xl)\b/.test(c) && /\bbg-(?:card|popover)\b/.test(c)) add('hand-card');
      if (e.name === 'span' && /rounded-(?:full|sm|xs)\b/.test(c) && /\btext-(?:caption|xs)\b/.test(c) && /(?:^|\s)px-/.test(c)) add('hand-chip');
    }
  }
  // A card spelled in a class table or a variable (not on an element) still counts once per literal.
  if (!inUi) {
    const onEl = new Set();
    for (const e of els) for (const c of classStrings(attributes(e.attrs))) onEl.add(c);
    for (const c of literals(text)) if (!onEl.has(c) && /rounded-(?:lg|xl)\b/.test(c) && /\bbg-(?:card|popover)\b/.test(c)) add('hand-card');
    add('own-floating', (text.match(/\b(?:useFloating|computePosition)\(/g) ?? []).length);
  }
  return counts;
}

const PHONE_CLASS_RULES = ['btn', 'chip', 'pill', 'tag', 'row', 'card', 'sheet', 'notice', 'banner', 'empty', 'meter', 'seg', 'switch'];
/** Phone web rule counts: raw elements and class words used as the contract's component names. */
function scanPhone(src) {
  const counts = {};
  const add = (rule, n = 1) => { if (n > 0) counts[rule] = (counts[rule] ?? 0) + n; };
  for (const e of elements(src)) {
    const a = attributes(e.attrs);
    if (e.name === 'button') add('raw-button');
    else if (e.name === 'input') { const t = strValue(a.type) ?? ''; if (!/hidden|file/.test(t)) add('raw-input'); }
    else if (e.name === 'select') add('raw-select');
    else if (e.name === 'textarea') add('raw-textarea');
    if (/\b(?:dialog|alertdialog)\b/.test(a.role === undefined ? '' : literals(a.role).join(' '))) add('hand-dialog');
    for (const c of classStrings(a)) {
      for (const w of c.split(/\s+/).filter(Boolean)) {
        for (const rule of PHONE_CLASS_RULES) if (w === rule || w.startsWith(`${rule}-`)) add(`class:${rule}`);
      }
    }
  }
  return counts;
}

const NATIVE_ELEMENTS = new Set(['Pressable', 'TextInput', 'Modal', 'Switch', 'ActivityIndicator']);
const LEGACY_ALIAS = /\b[A-Za-z_]+\[\s*['"](?:attn-needs(?:-foreground)?|error(?:-foreground|-contrast|-surface)?|warning(?:-foreground|-surface|-border)?)['"]\s*\]/g;
/** Native rule counts: hand-built primitives and legacy theme aliases. */
function scanNative(src, { isTheme = false } = {}) {
  const counts = {};
  const add = (rule, n = 1) => { if (n > 0) counts[rule] = (counts[rule] ?? 0) + n; };
  for (const e of elements(src)) if (NATIVE_ELEMENTS.has(e.name)) add(e.name);
  if (!isTheme) add('legacy-alias', (stripComments(src).match(LEGACY_ALIAS) ?? []).length);
  return counts;
}

const fs = require('node:fs');
const path = require('node:path');

function walk(dir, accept, out = []) {
  for (const n of fs.readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist') continue;
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, accept, out);
    else if (accept(p)) out.push(p);
  }
  return out;
}
const isSource = (p) => /\.tsx?$/.test(p) && !/\.(?:test|spec)\.tsx?$/.test(p) && !/\.d\.ts$/.test(p);
const posix = (p) => p.split(path.sep).join('/');

/** Where each surface lives, relative to the repo root, and what the scan skips. */
const SURFACES = {
  desktop: { dir: 'apps/renderer/src', skip: (rel) => rel.startsWith('test/') },
  phone: { dir: 'apps/phone/src', skip: (rel) => rel.startsWith('kit/') },
  native: { dir: 'apps/mobile/src', skip: (rel) => rel.startsWith('kit/') },
};

/** `{ "<file relative to the surface's src>": { rule: n } }` for every source with at least one hit. Test files and the kit's own folder are not scanned. */
function scanTree(root, surface) {
  const { dir, skip } = SURFACES[surface];
  const base = path.join(root, dir);
  const out = {};
  for (const p of walk(base, isSource)) {
    const rel = posix(path.relative(base, p));
    if (skip(rel)) continue;
    const src = fs.readFileSync(p, 'utf8');
    const counts = surface === 'desktop' ? scanDesktop(src, { inUi: rel.startsWith('ui/') }) : surface === 'phone' ? scanPhone(src) : scanNative(src, { isTheme: rel === 'theme.ts' });
    if (Object.keys(counts).length) out[rel] = counts;
  }
  return out;
}

/** Desktop baselines are one JSON per top folder (`ui/kit-baseline/<folder>.json`); root files of src go to `_root`. */
const desktopFolder = (rel) => (rel.includes('/') ? rel.split('/')[0] : '_root');
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
/** `_exempt.json` entries: `{ path (glob), rules ("*" or a list), reason }`. Returns `rules` for a file, or null when none apply. */
function exemptRules(entries, rel) {
  const hit = entries.filter((e) => globRe(e.path).test(rel));
  if (!hit.length) return null;
  return hit.some((e) => e.rules === '*') ? '*' : new Set(hit.flatMap((e) => e.rules));
}
/** The counts of a scan after the exempt entries are applied. */
function applyExempt(tree, entries) {
  const out = {};
  for (const [file, counts] of Object.entries(tree)) {
    const ex = exemptRules(entries, file);
    if (ex === '*') continue;
    const kept = Object.fromEntries(Object.entries(counts).filter(([r]) => !ex || !ex.has(r)));
    if (Object.keys(kept).length) out[file] = kept;
  }
  return out;
}

module.exports = { stripComments, elements, attributes, literals, classStrings, scanDesktop, scanPhone, scanNative, PHONE_CLASS_RULES, scanTree, desktopFolder, exemptRules, applyExempt, SURFACES, walk };
