#!/usr/bin/env node
// IDX-1985: `node scripts/check-prices.mjs [--db <copy of idx.db>] [--strict]`. Reads the public pricing page (a plain GET, nothing about the user
// is sent) and lists models on the page, in config or used (--db, opened read-only) with no price row, and rows whose price differs.
// Exit 0; with --strict, 1 when something is listed or the page could not be read.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'packages/protocol/src');
const { USAGE_PRICES, priceRowsFor } = await import(pathToFileURL(join(src, 'config-usage-ledger.ts')).href);
const strict = process.argv.includes('--strict');
const dbAt = process.argv.indexOf('--db');

/** "Claude Opus 4.8 ([retired](...))" -> claude-opus-4-8 */
const idOf = (name) => name.replace(/\(.*$/, '').trim().toLowerCase().replace(/[ .]+/g, '-');
const dollars = (cell) => Number(/\$([\d.]+)/.exec(cell)?.[1]);
const COLS = ['in', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'out'];

const findings = [];
const today = new Date().toISOString().slice(0, 10);
const rowFor = (id) => { const hit = priceRowsFor(id); return hit.guessed ? undefined : hit.rows.filter((r) => r.from <= today).sort((a, b) => (a.from < b.from ? 1 : -1))[0]; };

try {
  const res = await fetch(`${USAGE_PRICES.source}.md`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const page = await res.text();
  const table = page.split(/^## Model pricing$/m)[1]?.split(/^## /m)[0] ?? '';
  let seen = 0;
  for (const line of table.split('\n')) {
    if (!line.startsWith('| Claude ')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    const id = idOf(cells[0]);
    const long = /prompts over/.test(cells[0]);
    const row = rowFor(id);
    seen++;
    const have = long ? row?.over : row;
    const page5 = Object.fromEntries(COLS.map((c, i) => [c, dollars(cells[i + 1])]));
    const words = COLS.map((c) => `${c} ${page5[c]}`).join(', ');
    if (!have) findings.push(`no price: ${id}${long ? ' (long prompts)' : ''}: ${words}`);
    else if (COLS.some((c) => have[c] !== page5[c])) findings.push(`changed: ${id}${long ? ' (long prompts)' : ''}: page says ${words}`);
  }
  if (seen === 0) throw new Error('no price table found on the page');
} catch (e) {
  findings.push(`could not check the page (${e.message}): ${USAGE_PRICES.source}`);
}

const ids = new Set(readFileSync(join(src, 'config.ts'), 'utf8').match(/claude-(?:opus|sonnet|haiku|fable|mythos)-\d[\d-]*\d|claude-(?:opus|sonnet|haiku|fable|mythos)-\d/g) ?? []);
if (dbAt > 0) {
  const out = execFileSync('sqlite3', ['-readonly', process.argv[dbAt + 1], 'SELECT DISTINCT model FROM usage_messages WHERE model IS NOT NULL'], { encoding: 'utf8' });
  for (const m of out.split('\n')) if (m.startsWith('claude-')) ids.add(m);
}
for (const id of [...ids].sort()) if (!rowFor(id)) findings.push(`no price row for a model in use or offered: ${id}`);

console.log(findings.length === 0 ? `prices: match the page (table ${USAGE_PRICES.version})` : `prices (table ${USAGE_PRICES.version}):\n  ${findings.join('\n  ')}`);
process.exit(strict && findings.length > 0 ? 1 : 0);
