import { toCss } from '@idx/tokens';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/**
 * ticket 1259: a `var(--x)` that names nothing makes the whole `animation` declaration invalid. Nothing animates, `animationend` never
 * fires, and anything that waits for it (the boot veil) stays. Every variable an `--animate-*` value or a motion utility reads must be
 * declared by the token CSS or by styles.css itself.
 */
const styles = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
const declared = new Set([...`${toCss()}\n${styles}`.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));

/** The motion lines: `--animate-*` definitions and any `animation`/`transition` declaration. */
const motionLines = styles.split('\n').filter((l) => /--animate-[\w-]+\s*:|(?:^|[\s;{])(?:animation|transition)(?:-[\w-]+)?\s*:/.test(l));

it('every variable a motion line reads is declared (token CSS or styles.css)', () => {
  const missing = new Set<string>();
  for (const line of motionLines) {
    for (const m of line.matchAll(/var\(\s*(--[\w-]+)/g)) if (!declared.has(m[1]!)) missing.add(`${m[1]} in: ${line.trim().slice(0, 90)}`);
  }
  expect([...missing]).toEqual([]);
});

it('the motion lines that the boot veil and every kit layer use are found (the check is not vacuous)', () => {
  expect(motionLines.some((l) => l.includes('--animate-toast-out'))).toBe(true);
  expect(motionLines.some((l) => l.includes('--animate-popup-in'))).toBe(true);
  expect(declared.has('--ease-exit')).toBe(true);
  expect(declared.has('--ease-enter')).toBe(true);
});

it('an undefined variable is caught', () => {
  const line = '--animate-x: idx-fade-in var(--idx-motion-fast) var(--ease-nowhere) backwards;';
  const bad = [...line.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!).filter((v) => !declared.has(v));
  expect(bad).toEqual(['--ease-nowhere']);
});
