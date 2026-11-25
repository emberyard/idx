#!/usr/bin/env node
// IDX-1207, IDX-1422: CI step "Changelog fragment for the ticket" (ci-dev.yml). A fragment is OPTIONAL (IDX-1275, CLAUDE.md): a pull request
// into dev may carry packages/protocol/changelog.d/<KEY>.json or <KEY>-<suffix>.json. This step only reports: the fragment it found, or a
// GitHub notice that there is none. It never fails a pull request for a missing fragment (on 25 Nov 2026 that turned 56 of 71 runs red
// for PRs the local gate had merged green). The key is the first Jira key in the PR title, else the branch's (the ticket-key job is the
// one that requires a key). Fragments that DO exist stay strict: `node scripts/release-notes.ts --check` runs right after in the same step.
//   node scripts/ci/fragment-check.mjs --title <PR title> --branch <head ref> --base <base ref>
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BRANCH_RE } from './classify-changes.mjs';

export const FRAGMENT_DIR = 'packages/protocol/changelog.d';
const KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/;

/** Pure. names: file names in changelog.d. */
export function fragmentVerdict({ title = '', branch = '', base = '', names = [] } = {}) {
  if (base !== 'dev') return { ok: true, reason: `base is ${base || '(none)'}: the fragment rule applies to pull requests into dev` };
  if (BRANCH_RE.test(branch)) return { ok: true, reason: 'release version bump: it removes fragments' };
  const key = KEY.exec(title)?.[1] ?? KEY.exec(branch)?.[1] ?? '';
  if (!key) return { ok: true, note: true, reason: 'no Jira key in the PR title or the branch name, so no fragment is looked for (a fragment is optional)' };
  const hit = names.find((n) => n === `${key}.json` || new RegExp(`^${key}-[a-z0-9]+\\.json$`).test(n));
  if (hit) return { ok: true, reason: `${FRAGMENT_DIR}/${hit}` };
  return { ok: true, note: true, reason: `no ${FRAGMENT_DIR}/${key}.json: fine, a fragment is optional. Add one for a change people will see (docs/DEVELOPING.md)` };
}

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''; }

function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dir = join(root, FRAGMENT_DIR);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const v = fragmentVerdict({ title: arg(argv, '--title'), branch: arg(argv, '--branch'), base: arg(argv, '--base'), names });
  if (v.note) { console.log(`::notice::changelog fragment: ${v.reason}`); return 0; }
  console.log(`ok: ${v.reason}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(main(process.argv.slice(2)));
