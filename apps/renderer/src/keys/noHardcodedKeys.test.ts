import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Every key combo comes from the SHORTCUTS table (packages/protocol/src/config.ts) via keysFor(); a
// literal anywhere else drifts from the menu, Settings and the handlers. Tests are exempt.
const APPS = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const ROOTS = [join(APPS, 'renderer/src'), join(APPS, 'desktop/src')];
const LITERAL = /\b(?:mod|Cmd|CommandOrControl)\+/;
const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return sources(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) && n !== 'config.ts' ? [p] : [];
});

it('scans both apps', () => {
  for (const r of ROOTS) expect(sources(r).length, r).toBeGreaterThan(10);
});
it('no key-combo literals (mod+ / Cmd+ / CommandOrControl+) outside the shortcut table', () => {
  const hits = ROOTS.flatMap(sources).flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').flatMap((line, i) => (LITERAL.test(line) ? [`${relative(APPS, f)}:${i + 1}: ${line.trim()}`] : [])));
  expect(hits).toEqual([]);
});
