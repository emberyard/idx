#!/usr/bin/env node
// IDX-1195: static sweep. A live suite goes stale when a later change removes a test id, an aria-label, or a rules
// channel the suite still names. This reads the suites and greps apps/ and packages/ source. It does not launch IDX.
// Exit 1 when something a suite asserts is absent. `pnpm live:stale`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

const SUITE_FILE = /(?:-check|-test)\.mjs$|^(acctkinds|bgsurvive|connections|display-shards|dock-menu-test|permissions-test|rightpanel|shortcuts-guide-test|switch-test|trust-test|undoturn|usagereaders|windows)\.mjs$/;

const DYNAMIC = /\$\{|\s\+\s/;

/** A line that only proves the node is absent (a removed chip the suite must not see again). */
function absenceLine(line) {
  const negated = /(?:^|[^!])!\s*(?:document\.)?querySelector/.test(line) || /===\s*null|==\s*null|===\s*false|length\s*===\s*0/.test(line);
  return negated && !/\.click\(/.test(line);
}

/** A comma list, `||` or `??` means this name is one way to find the node, not the only one. */
function fallbackLine(line) {
  return /\|\||\?\?|\]\s*,/.test(line) || /\.remove\(\)/.test(line);
}

/** Pull the strings a suite treats as real UI or protocol facts. Dynamic strings and absence-only probes are left out. */
export function extractAssertions(source) {
  const testIds = new Set();
  const testIdPrefixes = new Set();
  const labels = new Set();
  const channels = new Set();
  const attrs = new Set();
  const lines = source.split('\n');
  const take = (set, raw, line) => {
    const s = String(raw ?? '').trim();
    if (!s || DYNAMIC.test(s) || absenceLine(line) || fallbackLine(line)) return;
    set.add(s);
  };
  for (const line of lines) {
    if (absenceLine(line) && !/data-testid\^=/.test(line)) {
      // Still record a test id when the same line also clicks or waits on a different one. Handled per match below.
    }
    for (const m of line.matchAll(/data-testid\s*=\s*["']([A-Za-z0-9_-]+)["']/g)) if (!absenceLine(line)) take(testIds, m[1], line);
    for (const m of line.matchAll(/\[data-testid=([A-Za-z0-9_-]+)\]/g)) if (!absenceLine(line)) take(testIds, m[1], line);
    for (const m of line.matchAll(/\[data-testid\^=["']?([A-Za-z0-9_-]+)["']?\]/g)) take(testIdPrefixes, m[1], line);
    for (const m of line.matchAll(/\[aria-label=(?:"([^"]+)"|'([^']+)'|([A-Za-z][^\]\s'"]*))\]/g)) if (!absenceLine(line)) take(labels, m[1] ?? m[2] ?? m[3], line);
    for (const m of line.matchAll(/aria-label=["']([^"']+)["']/g)) if (!absenceLine(line)) take(labels, m[1], line);
    for (const m of line.matchAll(/\.channel\s*===\s*['"]([a-z][a-z0-9-]*)['"]/g)) take(channels, m[1], line);
    for (const m of line.matchAll(/\[(data-[a-z][a-z0-9-]*)(?:=(?:["'][^"'\]]+["']|[A-Za-z0-9_-]+))?\]/g)) {
      if (m[1] !== 'data-testid' && !absenceLine(line)) take(attrs, m[1], line);
    }
  }
  return { testIds: [...testIds], testIdPrefixes: [...testIdPrefixes], labels: [...labels], channels: [...channels], attrs: [...attrs] };
}

function walk(dir, out) {
  let names;
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (name === 'node_modules' || name === 'dist' || name === 'coverage' || name === 'changelog.d') continue;
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?|mjs|cjs|css)$/.test(name)) out.push(p);
  }
}

/** One blob of source the assertions are matched against. Suites are excluded so they cannot satisfy themselves. */
export function loadCorpus(root) {
  const files = [];
  for (const top of ['apps', 'packages']) walk(join(root, top), files);
  return files.map((f) => readFileSync(f, 'utf8')).join('\n');
}

export function suiteFiles(liveDir) {
  return readdirSync(liveDir).filter((n) => SUITE_FILE.test(n) && n !== 'stale-check.mjs').map((n) => join(liveDir, n));
}

/** A test id built as `prefix${id}` counts when that template is in source and the suffix is a quoted token. */
function composed(corpus, id) {
  const cut = id.lastIndexOf('-');
  if (cut > 0) {
    const prefix = id.slice(0, cut + 1);
    const suffix = id.slice(cut + 1);
    if (suffix && corpus.includes(`${prefix}\${`) && (corpus.includes(`'${suffix}'`) || corpus.includes(`"${suffix}"`))) return true;
  }
  const space = id.indexOf(' ');
  if (space > 0) {
    const head = id.slice(0, space + 1);
    if (corpus.includes(`${head}\${`)) return true;
  }
  return false;
}

export function missingIn(corpus, assertions) {
  const missing = [];
  const has = (s) => corpus.includes(s);
  for (const id of assertions.testIds) if (!has(id) && !composed(corpus, id)) missing.push({ kind: 'testid', value: id });
  for (const prefix of assertions.testIdPrefixes) {
    if (!has(prefix)) missing.push({ kind: 'testid-prefix', value: prefix });
  }
  for (const label of assertions.labels) if (!has(label) && !composed(corpus, label)) missing.push({ kind: 'label', value: label });
  for (const channel of assertions.channels) if (!has(channel)) missing.push({ kind: 'channel', value: channel });
  for (const attr of assertions.attrs) if (!has(attr)) missing.push({ kind: 'attr', value: attr });
  return missing;
}

export function sweep({ root = ROOT, liveDir = join(root, 'scripts', 'live'), corpus } = {}) {
  const text = corpus ?? loadCorpus(root);
  const hits = [];
  for (const file of suiteFiles(liveDir)) {
    const assertions = extractAssertions(readFileSync(file, 'utf8'));
    for (const m of missingIn(text, assertions)) hits.push({ file: relative(root, file), ...m });
  }
  return hits;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const hits = sweep();
  if (hits.length === 0) {
    console.log('stale-check: nothing a live suite names is missing from apps/ or packages/');
    process.exit(0);
  }
  console.error(`stale-check: ${hits.length} missing`);
  for (const h of hits) console.error(`${h.file}: ${h.kind} ${h.value}`);
  process.exit(1);
}
