#!/usr/bin/env node
// IDX-544: the mechanical half of a version bump, so no agent hand-edits 14 files. Pure edits on files under --root (default: this repo):
//   node scripts/release/prepare-release.mjs --version 0.1.42 --notes notes.json [--date 2026-10-24] [--db-migration "DB v25"] [--status "custom text"] [--root dir]
//   notes.json = { "headlines": ["..."], "new": ["..."], "improved": ["..."], "fixed": ["..."] }  (the changelog entry, plain words; headlines required)
// Changes: "version" in the root, apps/* and packages/* package.json · README version badge · CLAUDE.md "Status (...)" line (the old one becomes "Previous: ...") ·
// the new entry at the top of packages/protocol/src/changelog.ts. Then run `node scripts/release-notes.ts --check` (CI does the same on the PR).
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** Replace the first top-level "version" value in a package.json text, keeping formatting. */
export function bumpPackageJson(text, version) {
  const re = /("version"\s*:\s*")(\d+\.\d+\.\d+)(")/;
  if (!re.test(text)) throw new Error('no "version" field');
  return text.replace(re, `$1${version}$3`);
}

export function bumpReadme(text, version) {
  const re = /(&nbsp;·&nbsp;)v\d+\.\d+\.\d+(&nbsp;·&nbsp;private beta)/;
  if (!re.test(text)) throw new Error('README version badge not found');
  return text.replace(re, `$1v${version}$2`);
}

/** CLAUDE.md: "- Status (D): vOLD in release: REST" becomes "- Status (today): vNEW in release: <headlines>. <db note> Previous: vOLD (D): REST". */
export function rewriteStatus(text, { version, date, headlines, dbMigration, status }) {
  const re = /^- Status \((\d+ \w+ \d{4})\): (v\d+\.\d+\.\d+) in release: (.*)$/gm;
  const all = [...text.matchAll(re)];
  const m = all[all.length - 1]; // the newest Status line (CLAUDE.md can carry an older one above it)
  if (!m) throw new Error('CLAUDE.md "- Status (...): vX in release:" line not found');
  const body = status ?? headlines.map((h) => h.replace(/\s+$/, '')).join(' ').replace(/\.$/, '');
  const db = dbMigration ? `${dbMigration.replace(/\.$/, '')}.` : 'No DB migration.';
  const line = `- Status (${longDate(date)}): v${version} in release: ${body}. ${db} Previous: ${m[2]} (${m[1]}): ${m[3]}`;
  return text.slice(0, m.index) + line + text.slice(m.index + m[0].length);
}

const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** The TS text of one changelog entry, in the file's own layout. */
export function entryText({ version, date, headlines, new: nw, improved, fixed }) {
  const list = (name, a) => (a && a.length ? [`    ${name}: [`, ...a.map((s) => `      ${q(s)},`), '    ],'] : []);
  return ['  {', `    version: ${q(version)}, date: ${q(date)},`, `    headlines: [${headlines.map(q).join(', ')}],`, ...list('new', nw), ...list('improved', improved), ...list('fixed', fixed), '  },'].join('\n') + '\n';
}

export function insertEntry(text, entry) {
  const head = 'export const CHANGELOG: readonly ChangelogEntry[] = [\n';
  const at = text.indexOf(head);
  if (at < 0) throw new Error('CHANGELOG array not found');
  if (text.includes(`version: '${entry.version}'`)) throw new Error(`changelog already has ${entry.version}`);
  const i = at + head.length;
  return text.slice(0, i) + entryText(entry) + text.slice(i);
}

function packageJsons(root) {
  const out = [join(root, 'package.json')];
  for (const dir of ['apps', 'packages']) {
    const d = join(root, dir);
    if (!existsSync(d)) continue;
    for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(d, e.name, 'package.json'))) out.push(join(d, e.name, 'package.json'));
  }
  return out;
}

export function prepare({ root, version, notes, date, dbMigration, status }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`bad version '${version}'`);
  if (!notes?.headlines?.length) throw new Error('notes.json needs at least one headline');
  const changed = [];
  const write = (f, t) => { writeFileSync(f, t); changed.push(f.slice(root.length + 1)); };
  for (const f of packageJsons(root)) { const t = readFileSync(f, 'utf8'); const n = bumpPackageJson(t, version); if (n !== t) write(f, n); }
  const readme = join(root, 'README.md'); write(readme, bumpReadme(readFileSync(readme, 'utf8'), version));
  const claude = join(root, 'CLAUDE.md'); write(claude, rewriteStatus(readFileSync(claude, 'utf8'), { version, date, headlines: notes.headlines, dbMigration, status }));
  const cl = join(root, 'packages/protocol/src/changelog.ts');
  write(cl, insertEntry(readFileSync(cl, 'utf8'), { version, date, headlines: notes.headlines, new: notes.new, improved: notes.improved, fixed: notes.fixed }));
  return changed;
}

function main(argv) {
  const o = { root: resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), date: new Date().toISOString().slice(0, 10) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version') o.version = argv[++i].replace(/^v/, '');
    else if (a === '--notes') o.notes = JSON.parse(readFileSync(argv[++i], 'utf8'));
    else if (a === '--date') o.date = argv[++i];
    else if (a === '--db-migration') o.dbMigration = argv[++i];
    else if (a === '--status') o.status = argv[++i];
    else if (a === '--root') o.root = resolve(argv[++i]);
    else { console.error(`prepare-release: unknown argument ${a}`); return 2; }
  }
  if (!o.version || !o.notes) { console.error('usage: prepare-release.mjs --version X --notes notes.json [--date YYYY-MM-DD] [--db-migration TEXT] [--status TEXT] [--root dir]'); return 2; }
  try { console.log(prepare(o).join('\n')); return 0; } catch (e) { console.error(`prepare-release: ${e.message}`); return 1; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
