import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { numericLiterals } from '../test/numericLiterals';

/*
 * Constants lint (IDX-35). Sizes, durations, limits and counts live in packages/protocol/src/config.ts (and
 * config-desktop.ts) or @idx/tokens, never as literals in component or service source. Scans renderer, desktop and
 * host source (tests, test helpers and config files exempt). A literal is flagged when it has two or more digits
 * (`16`, `1500`, `0.35`, `2_000`); 0–9 and 100 (percentages) pass, so indices and small arithmetic stay readable.
 */
const APPS = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const ROOTS = ['renderer/src', 'desktop/src', 'host/src'].map((r) => join(APPS, r));
const EXEMPT_FILES = /(^|\/)(config|config-desktop)\.ts$|\.test\.tsx?$|\.d\.ts$|(^|\/)(test|testing)(\/|\.ts$)|(^|\/)test-setup\.ts$|(^|\/)fake-driver\.ts$|(^|\/)capture(\.tsx$|\/)/;
const ALLOWED = new Set(['100']);
const decimal = (text: string): string => { const t = text.replace(/_/g, '').replace(/n$/, ''); return /^0[xbo]/i.test(t) ? String(Number(t)) : t; };
const flagged = (text: string): boolean => /\d{2,}/.test(decimal(text)) && !ALLOWED.has(text);

const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return sources(p);
  return /\.tsx?$/.test(n) && !EXEMPT_FILES.test(relative(APPS, p)) ? [p] : [];
});

export function lintHits(): string[] {
  return ROOTS.flatMap(sources).flatMap((f) => {
    const src = readFileSync(f, 'utf8');
    const lines = src.split('\n');
    return numericLiterals(src).filter((h) => flagged(h.text)).map((h) => `${relative(APPS, f)}:${h.line}: ${h.text}  ← ${lines[h.line - 1]?.trim()}`);
  });
}

describe('constants lint', () => {
  it('the lexer skips comments, strings, templates and regexes, and finds numbers inside template expressions', () => {
    const src = [
      "// 1500 in a comment", "/* 300 */ const a = 'x 42 y';", 'const r = /\\d{2,}/g;', 'const t = `w ${a * 60} 99`;',
      'const b = c / 16;', 'const d = 0.35 + 1_000 + 0x1f + 2 + 100;',
    ].join('\n');
    expect(numericLiterals(src).map((h) => `${h.line}:${h.text}`)).toEqual(['4:60', '5:16', '6:0.35', '6:1_000', '6:0x1f', '6:2', '6:100']);
    expect(numericLiterals(src).filter((h) => flagged(h.text)).map((h) => h.text)).toEqual(['60', '16', '0.35', '1_000', '0x1f']);
  });
  it('scans all three apps', () => {
    for (const r of ROOTS) expect(sources(r).length, r).toBeGreaterThan(5);
  });
  it('no numeric size / duration / count literals outside config.ts and tokens', () => {
    expect(lintHits()).toEqual([]);
  });
});
