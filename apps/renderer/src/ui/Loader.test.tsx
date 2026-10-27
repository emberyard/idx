import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Loader } from './Loader';
import { StatusGlyph } from './StatusGlyph';

// ticket 651. jsdom runs no CSS, so the motion rules are read from disk; the live check (pnpm live:loaders) measures the real frames.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css'), 'utf8');
const reducedBlock = (() => {
  const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  return '';
})();

describe('Loader (ticket 651: one calm loader that reads as alive)', () => {
  it('draws a faint full track and a short arc, in the quiet ink (never amber)', () => {
    const { container } = render(<Loader />);
    const svg = container.querySelector('svg[data-loader-mark]')!;
    expect(svg.getAttribute('data-loader-mark')).toBe('moving');
    expect(svg.querySelector('circle')!.getAttribute('stroke-opacity')).toBe('0.25');
    expect(svg.querySelector('path')).not.toBeNull();
    expect(svg.getAttribute('class')).toContain('animate-loader');
    expect(svg.getAttribute('class')).not.toMatch(/attn|warning|approval/);
  });
  it('a still loader (list rows) breathes instead of turning', () => {
    const { container } = render(<Loader still />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-loader-mark')).toBe('still');
    expect(svg.getAttribute('class')).toContain('animate-loader-breathe');
  });
  it('phase-locks its animation to the document clock, so a re-render or remount never restarts the turn', () => {
    const anim = { startTime: 1234 as number | null };
    const proto = SVGElement.prototype as unknown as { getAnimations?: () => unknown[] };
    const had = proto.getAnimations;
    proto.getAnimations = () => [anim];
    try { render(<Loader />); } finally { if (had) proto.getAnimations = had; else delete proto.getAnimations; }
    expect(anim.startTime).toBe(0);
  });
  it('working turns, running (a list row) is the same mark held still', () => {
    const { container } = render(<><StatusGlyph kind="working" label="w" /><StatusGlyph kind="running" label="r" /></>);
    expect(container.querySelector('[data-glyph=working] [data-loader-mark=moving]')).not.toBeNull();
    expect(container.querySelector('[data-glyph=running] [data-loader-mark=still]')).not.toBeNull();
  });
  it('no repeating indicator is stepped (a jump-then-hold reads as stuck)', () => {
    expect(css).not.toMatch(/steps\(/);
    expect(css).toMatch(/--animate-loader: idx-spin var\(--idx-motion-loader-period\) linear infinite/);
  });
  it('reduced motion: a loader breathes forever instead of freezing into an arc', () => {
    expect(reducedBlock).toMatch(/\[data-loader-mark\]\s*\{[^}]*animation-name: idx-breathe !important[^}]*animation-iteration-count: infinite !important/);
  });
});
