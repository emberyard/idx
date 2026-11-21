#!/usr/bin/env node
// IDX-1207: CI job `changelog-fragment`. A pull request into dev must carry a changelog fragment for its ticket:
// packages/protocol/changelog.d/<KEY>.json or <KEY>-<suffix>.json (the same rule as `pnpm check:pr`). The key is the first Jira key in the
// PR title (the ticket-key job requires one), else the branch's. A release version-bump branch deletes fragments, so it is exempt.
// Shape and wording of the fragments are checked by `node scripts/release-notes.ts --check` in the same job.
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
  if (!key) return { ok: false, reason: 'no Jira key in the PR title or the branch name' };
  const hit = names.find((n) => n === `${key}.json` || new RegExp(`^${key}-[a-z0-9]+\\.json$`).test(n));
  if (hit) return { ok: true, reason: `${FRAGMENT_DIR}/${hit}` };
  return { ok: false, reason: `no ${FRAGMENT_DIR}/${key}.json (or ${key}-<suffix>.json). Tooling-only work: {"behind":["one plain line"]} (docs/DEVELOPING.md)` };
}

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''; }

function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dir = join(root, FRAGMENT_DIR);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const v = fragmentVerdict({ title: arg(argv, '--title'), branch: arg(argv, '--branch'), base: arg(argv, '--base'), names });
  if (v.ok) { console.log(`ok: ${v.reason}`); return 0; }
  console.log(`::error::changelog fragment missing: ${v.reason}`);
  return 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(main(process.argv.slice(2)));
