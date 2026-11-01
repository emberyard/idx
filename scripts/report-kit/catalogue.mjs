#!/usr/bin/env node
// IDX-508: report catalogue. `node scripts/report-kit/catalogue.mjs <folder> [--checkpoint <report.html> [--at <ISO time>]]`
// writes <folder>/index.html: every report in the folder, newest first (time, title, what changed, link), the newest marked LATEST.
// A checkpoint is a frozen copy: `--checkpoint` copies a report into the folder under a time-stamped name and never overwrites
// or edits a file. The page has no script, no auto-refresh and no "seen" tracking: it is a plain list, rebuilt when you run this.
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Mirror of REPORT_TOOLS.catalogue in packages/protocol/src/config.ts (a test keeps them equal). */
export const CATALOGUE = {
  indexName: 'index.html',
  latestLabel: 'LATEST',
  title: 'Reports',
  columns: ['Time', 'Report', 'What changed'],
  changedFallbackChars: 200,
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const meta = (html, name) => {
  const m = html.match(new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`, 'i'));
  return m ? decode(m[1]).trim() : '';
};
const STAMP = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/;

/** Reads what the list needs from one report's HTML. `mtimeMs` is the last resort for the time. */
export function readReport(file, html, mtimeMs) {
  const title = decode((html.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]).trim() || file.replace(/\.html$/i, '');
  // A checkpoint's own time is when it was frozen (its file name); else the report's own time; else the file time.
  const s = file.match(STAMP);
  let t = s ? Date.parse(`${s[1]}-${s[2]}-${s[3]}T${s[4]}:${s[5]}:${s[6]}Z`) : NaN;
  let timeFrom = 'file name';
  if (Number.isNaN(t)) { t = Date.parse(meta(html, 'report-time')); timeFrom = 'report'; }
  if (Number.isNaN(t)) { t = mtimeMs; timeFrom = 'file time'; }
  let changed = meta(html, 'report-changed');
  if (!changed) {
    const first = html.match(/<div class="tldr">[\s\S]*?<li>([\s\S]*?)<\/li>/i);
    changed = first ? decode(first[1].replace(/<[^>]*>/g, '')).trim() : '';
    if (changed.length > CATALOGUE.changedFallbackChars) changed = changed.slice(0, CATALOGUE.changedFallbackChars - 1) + '…';
  }
  return { file, title, t, timeFrom, changed };
}

/** Newest first; equal times fall back to the file name so the order never flips between runs. */
export function sortReports(list) {
  return [...list].sort((a, b) => b.t - a.t || (a.file < b.file ? 1 : -1));
}

const when = (t) => new Date(t).toISOString().replace('T', ' ').replace(/:\d\d(\.\d+)?Z$/, ' UTC');

/** List -> one static HTML page. Pure: same list, same bytes. */
export function renderIndex(list) {
  const rows = sortReports(list).map((r, i) => `<tr><td><time datetime="${new Date(r.t).toISOString()}">${esc(when(r.t))}</time>${r.timeFrom === 'file time' ? ' <span class="m">(file time)</span>' : ''}</td><td>${i === 0 ? `<strong class="latest">${esc(CATALOGUE.latestLabel)}</strong> ` : ''}<a href="${encodeURIComponent(r.file)}">${esc(r.title)}</a></td><td>${r.changed ? esc(r.changed) : '<span class="m">Not stated</span>'}</td></tr>`).join('\n');
  const body = list.length
    ? `<table><thead><tr>${CATALOGUE.columns.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>\n<tbody>\n${rows}\n</tbody></table>`
    : '<p>No reports in this folder yet.</p>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(CATALOGUE.title)}</title>
<style>
:root{color-scheme:light dark;--bg:#e6e3dc;--ink:#201e1a;--ink-2:#4f4b43;--line:#c4bfb3;--accent:#2f4fa8}
@media (prefers-color-scheme:dark){:root{--bg:#14161a;--ink:#eceef2;--ink-2:#aab0bb;--line:#363b44;--accent:#8ab0ff}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1000px;margin:0 auto;padding:24px 16px 64px;overflow-x:auto}
h1{font-size:clamp(26px,5vw,36px);margin:8px 0 16px}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--ink-2)}
td:first-child{white-space:nowrap}
a{color:var(--accent)}
a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.latest{font-size:12px;letter-spacing:.06em;border:1px solid var(--accent);border-radius:4px;padding:1px 6px;color:var(--accent)}
.m{color:var(--ink-2)}
</style>
</head>
<body>
<main>
<h1>${esc(CATALOGUE.title)}</h1>
${body}
</main>
</body>
</html>
`;
}

/** Reads every report in a folder (every .html except the index). */
export function scanFolder(dir) {
  return readdirSync(dir)
    .filter((f) => /\.html$/i.test(f) && f !== CATALOGUE.indexName)
    .map((f) => readReport(f, readFileSync(join(dir, f), 'utf8'), statSync(join(dir, f)).mtimeMs));
}

const slugOf = (s) => s.toLowerCase().replace(/\.html$/i, '').replace(/^\d{8}-\d{6}-/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'report';
const stampOf = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-').replace(/Z$/, '');

/** Copies a report into the folder as a frozen, time-stamped file. Never overwrites. Returns the new file name. */
export function checkpoint(dir, reportPath, at = new Date().toISOString()) {
  if (Number.isNaN(Date.parse(at))) throw new Error(`--at needs an ISO time, got "${at}"`);
  const name = `${stampOf(at)}-${slugOf(basename(reportPath))}.html`;
  const target = join(dir, name);
  if (existsSync(target)) throw new Error(`${name} already exists; a checkpoint is never overwritten`);
  copyFileSync(reportPath, target);
  return name;
}

export function writeIndex(dir) {
  const list = scanFolder(dir);
  writeFileSync(join(dir, CATALOGUE.indexName), renderIndex(list));
  return list.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const cp = take('--checkpoint');
  const at = take('--at');
  const dir = args[0];
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) { console.error('usage: node scripts/report-kit/catalogue.mjs <folder> [--checkpoint <report.html> [--at <ISO time>]]'); process.exit(2); }
  if (cp) console.log(`frozen copy: ${checkpoint(dir, cp, at)}`);
  console.log(`wrote ${join(dir, CATALOGUE.indexName)} (${writeIndex(dir)} reports)`);
}
