import { RENDERER } from '#config';
import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { motion } from '@idx/tokens';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { KNOWN_MOTION_UTILITIES, motionHits, parseCssGates, scanRendererMotion } from './motionGate';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const styles = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');

it('a literal duration fails', () => {
  const hits = motionHits('.a { transition: opacity 150ms ease; }', 'scratch.css');
  expect(hits.map((h) => h.reason)).toContain('literal-duration');
});

it('a literal curve fails, a token curve passes (ticket 1259)', () => {
  expect(motionHits('.a { transition: opacity var(--idx-motion-quick) cubic-bezier(0.1, 0.7, 0.3, 1); }', 'scratch.css').map((h) => h.reason)).toContain('literal-easing');
  expect(motionHits('.a { transition: opacity var(--idx-motion-quick) ease-in-out; }', 'scratch.css').map((h) => h.reason)).toContain('literal-easing');
  expect(motionHits('className="transition-quick ease-out"', 'scratch.tsx').map((h) => h.reason)).toContain('literal-easing');
  expect(motionHits('className="transition-quick ease-(--ease-enter)"', 'scratch.tsx')).toEqual([]);
  expect(motionHits('.a { animation: idx-spin var(--idx-motion-loader-period) linear infinite; }\n@media (prefers-reduced-motion: reduce) { .a { animation: none; } }', 'scratch.css')).toEqual([]);
});

it('a token duration with no reduced-motion gate fails', () => {
  const hits = motionHits('.a { transition: opacity var(--idx-motion-quick) var(--ease-enter); }', 'scratch.css');
  expect(hits).toEqual([expect.objectContaining({ reason: 'missing-gate' })]);
});

it('the same rule passes when a reduced-motion block names that selector', () => {
  const src = `.a { transition: opacity var(--idx-motion-quick) var(--ease-enter); }
@media (prefers-reduced-motion: reduce) { .a { transition: none; } }`;
  expect(motionHits(src, 'scratch.css')).toEqual([]);
});

it('motion-safe with a token and motion-reduce on the same line passes', () => {
  const src = 'className="motion-safe:duration-(--idx-motion-quick) motion-reduce:transition-none"';
  expect(motionHits(src, 'scratch.tsx')).toEqual([]);
});

it('a known utility passes', () => {
  expect(motionHits('className="transition-quick"', 'scratch.tsx')).toEqual([]);
});

it('a bare transition-opacity fails', () => {
  const hits = motionHits('className="transition-opacity"', 'scratch.tsx');
  expect(hits.map((h) => h.reason)).toContain('missing-gate');
});

it('transition none and animation none pass', () => {
  expect(motionHits('.a { transition: none; }', 'scratch.css')).toEqual([]);
  expect(motionHits('.a { animation: none; }', 'scratch.css')).toEqual([]);
});

it('a token animation custom property passes, and a literal one fails', () => {
  expect(motionHits('--animate-fade-in: idx-fade-in var(--idx-motion-quick) var(--ease-enter) backwards;', 'scratch.css')).toEqual([]);
  expect(motionHits('--animate-fade-in: idx-fade-in 150ms ease;', 'scratch.css').map((h) => h.reason)).toContain('literal-duration');
});

it('every known utility nests a reduced-motion query', () => {
  const { utilities } = parseCssGates(styles);
  for (const name of KNOWN_MOTION_UTILITIES) expect(utilities.get(name), name).toBe(true);
});

it('reduced motion zeroes travel and scale and keeps the short fade', () => {
  const start = styles.indexOf('ticket 1181: reduced motion zeroes');
  const block = styles.slice(start, styles.indexOf('ticket 1175 (polish R12)'));
  expect(block).toContain('--idx-motion-base: var(--idx-motion-fast)');
  expect(block).toContain('--idx-motion-rise:');
  expect(block).toContain('--idx-motion-popup-scale: 1');
  expect(block).not.toContain('--idx-motion-quick:');
  expect(block).not.toContain('--idx-motion-fast: 0');
});

it('the hold fill and the disclosure exit stay on the motion tokens', () => {
  expect(SERIOUS_APPROVAL.holdMs).toBe(Number.parseFloat(motion.attention));
  expect(RENDERER.disclosureExitMs).toBe(Number.parseFloat(motion.exit));
});

it('the desktop renderer and the lab have no ungated or literal motion', () => {
  // ticket 1905: the loader marks step on purpose (a smooth ring cost a tenth of a core). Only those, on the loader tokens.
  const stepped = /var\(--idx-motion-loader[\w-]*\) steps\(\d+\) infinite/;
  const hits = scanRendererMotion(root).filter((h) => !(h.reason === 'literal-easing' && stepped.test(readFileSync(join(root, h.file), 'utf8').split('\n')[h.line - 1]!)));
  expect(hits).toEqual([]);
});
