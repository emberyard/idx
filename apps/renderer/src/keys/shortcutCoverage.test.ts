import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { SHORTCUTS, type ShortcutId } from '#config';
import { DICTATION } from '@idx/protocol/config-voice';

/**
 * IDX-1194: every shortcut in the one table has a handler, and every handler id is in the table.
 * A handler is a top-level `useShortcuts` key, a menu `sc` / `scAccel`, a browser-page action, or a
 * `hitShortcut` / `keysFor` / `shortcutInfo` call in a file that actually listens for keys.
 * Tooltip-only calls in other files do not count, or a row could pass with nothing behind it.
 */
const APPS = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const ROOTS = [join(APPS, 'renderer/src'), join(APPS, 'desktop/src')];
const HANDLER = /onKeyDown|addEventListener\(\s*['"]keydown['"]|function keyIntent|function detectTrigger|function useCardKeys|function browserKeyAction|function onLinkKeyDown/;
const ID = "([A-Za-z][A-Za-z0-9.]*)";
const CITE = new RegExp(`(?:hitShortcut|keysFor|shortcutInfo)\\(\\s*(?:[A-Za-z0-9_.]+\\s*,\\s*)?'${ID}'`, 'g');

const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return sources(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
});

function useShortcutIds(src: string): string[] {
  const ids: string[] = [];
  let i = 0;
  while (i < src.length) {
    const start = src.indexOf('useShortcuts(', i);
    if (start < 0) break;
    i = start + 'useShortcuts('.length;
    while (i < src.length && /\s/.test(src[i] ?? '')) i++;
    if (src[i] !== '{') { i++; continue; }
    i++;
    let depth = 1;
    let expect = true;
    while (i < src.length && depth > 0) {
      const c = src[i] ?? '';
      if (c === '/' && src[i + 1] === '/') {
        const nl = src.indexOf('\n', i);
        i = nl < 0 ? src.length : nl + 1;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        i = end < 0 ? src.length : end + 2;
        continue;
      }
      if (depth === 1 && expect && !/\s/.test(c)) {
        const key = /^(?:'([A-Za-z][A-Za-z0-9.]*)'|"([A-Za-z][A-Za-z0-9.]*)"|([A-Za-z][A-Za-z0-9]*))\s*:/.exec(src.slice(i));
        if (key) {
          const id = key[1] ?? key[2] ?? key[3];
          if (id) ids.push(id);
          i += key[0].length;
          expect = false;
          continue;
        }
      }
      if (c === "'" || c === '"' || c === '`') {
        const q = c;
        i++;
        while (i < src.length && src[i] !== q) i += src[i] === '\\' ? 2 : 1;
        i++;
        continue;
      }
      if (c === '{') { depth++; i++; continue; }
      if (c === '}') {
        depth--;
        i++;
        continue;
      }
      if (depth === 1 && c === ',') { expect = true; i++; continue; }
      i++;
    }
  }
  return ids;
}

/** A row named through a config constant rather than a literal (dictation reads `DICTATION.shortcutId`). */
const NAMED: Readonly<Record<string, string>> = { 'DICTATION.shortcutId': DICTATION.shortcutId };

function cited(src: string): string[] {
  const named = Object.entries(NAMED).filter(([ref]) => new RegExp(`(?:hitShortcut|keysFor|shortcutInfo)\\(\\s*${ref.replace('.', '\\.')}\\b`).test(src)).map(([, id]) => id);
  return [...[...src.matchAll(CITE)].map((m) => m[1] ?? ''), ...named].filter((id) => id.length > 0);
}

it('every table row has a handler, and every handler id is in the table', () => {
  const bound = new Set<string>();
  const files = ROOTS.flatMap(sources);
  expect(files.length).toBeGreaterThan(20);
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const rel = relative(APPS, file);
    for (const id of useShortcutIds(src)) bound.add(id);
    if (rel.endsWith('desktop/src/main/menu/app-menu.ts')) {
      for (const m of src.matchAll(/(?:sc|scAccel)\(\s*'([A-Za-z][A-Za-z0-9.]*)'/g)) if (m[1]) bound.add(m[1]);
    }
    if (rel.endsWith('desktop/src/main/browser/browser-keys.ts')) {
      for (const m of src.matchAll(/\['([A-Za-z][A-Za-z0-9.]*)',\s*'/g)) if (m[1]) bound.add(m[1]);
    }
    if (HANDLER.test(src)) for (const id of cited(src)) bound.add(id);
  }
  const table = new Set<ShortcutId>(SHORTCUTS.map((s) => s.id));
  const missing = [...table].filter((id) => !bound.has(id)).sort();
  const unknown = [...bound].filter((id) => !table.has(id as ShortcutId)).sort();
  expect(unknown, 'handler id missing from SHORTCUTS').toEqual([]);
  expect(missing, 'SHORTCUTS row with no handler').toEqual([]);
});
