#!/usr/bin/env node
// IDX-746 (plan P2/T7): write packages/protocol/fixtures/host/<version>.json for released tags, from `git show <tag>:...` only
// (nothing is checked out, built or run). Each file: { version, protocol, phoneMethods, events }. JSON Schemas of the methods are a later step.
// Usage: node scripts/compat/backfill-fixtures.mjs v0.1.51 v0.1.52 ...   (default: v0.1.50 .. v0.1.59)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tags = process.argv.length > 2 ? process.argv.slice(2) : Array.from({ length: 10 }, (_, i) => `v0.1.${50 + i}`);

const show = (tag, path) => {
  try { return execFileSync('git', ['-C', root, 'show', `${tag}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }); } catch { return null; }
};
/** The quoted names inside `<key>: [ ... ]` of the PHONE_REMOTE block, comments removed. */
const list = (src, key) => {
  const block = src.slice(src.indexOf('export const PHONE_REMOTE'));
  const m = new RegExp(`\\n  ${key}: \\[([\\s\\S]*?)\\] as const`).exec(block);
  if (!m) return [];
  return [...m[1].replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
};

mkdirSync(join(root, 'packages', 'protocol', 'fixtures', 'host'), { recursive: true });
for (const tag of tags) {
  const version = tag.replace(/^v/, '');
  const src = show(tag, 'packages/protocol/src/config.ts');
  if (!src) { console.error(`skip ${tag}: no packages/protocol/src/config.ts`); continue; }
  const protocol = Number(/export const PROTOCOL_VERSION = (\d+)/.exec(src)?.[1] ?? 1);
  const fixture = { version, protocol, phoneMethods: src.includes('export const PHONE_REMOTE') ? list(src, 'methods') : [], events: src.includes('export const PHONE_REMOTE') ? list(src, 'events') : [] };
  writeFileSync(join(root, 'packages', 'protocol', 'fixtures', 'host', `${version}.json`), `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`${version}: protocol ${protocol}, ${fixture.phoneMethods.length} phone methods, ${fixture.events.length} events`);
}
