import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import allowed from './focusMoves.allow.json';

/**
 * ticket 1882: a focus move nobody pressed for goes through `focusPolicy.ts` (`moveFocus`, `mayMoveFocus`). A raw `.focus()` or `autoFocus` is only for
 * the direct, immediate result of a press; `focusMoves.allow.json` counts those per file, so a new one fails here until it is looked at.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Window and tile focus, not the keyboard's place on the page. */
const NOT_DOM = /(views|tileActions)\.focus\(/g;
const RAW = /\.focus(\?\.)?\(|\bautoFocus(?=\s*(?:\/?>|=\{(?!autoFocus\b)|$|\s[a-zA-Z]))/g;

export function rawFocusCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (name !== 'test' && name !== '__kit__') walk(path); continue; }
      if (!/\.tsx?$/.test(name) || /\.test\.|test-setup/.test(name) || name === 'focusPolicy.ts') continue;
      const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(NOT_DOM, '');
      const n = code.match(RAW)?.length ?? 0;
      if (n > 0) out[relative(SRC, path)] = n;
    }
  };
  walk(SRC);
  return out;
}

describe('focus moves guard', () => {
  it('no file has more raw focus moves than were looked at', () => {
    const list: Record<string, number> = allowed;
    const over = Object.entries(rawFocusCounts()).filter(([file, n]) => n > (list[file] ?? 0)).map(([file, n]) => `${file}: ${n} (looked at: ${list[file] ?? 0}). Unasked or delayed? Use ui/focusPolicy.`);
    expect(over).toEqual([]);
  });
});
