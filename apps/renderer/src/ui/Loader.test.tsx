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
    expect(svg.querySelector('circle')!.getAttribute('stroke-opacity')).toBe('0.3');
    expect(svg.querySelector('path')).not.toBeNull();
    expect(svg.getAttribute('class')).toContain('animate-loader');
    expect(svg.getAttribute('class')).not.toMatch(/attn|warning|approval/);
  });
  it('a still loader (list rows) is static: it neither turns nor breathes (ticket 1183)', () => {
    const { container } = render(<Loader still />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-loader-mark')).toBe('still');
    expect(svg.getAttribute('class')).not.toMatch(/animate-loader/);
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
  it('only the two loader marks are stepped (ticket 1905: a smooth ring cost a tenth of a core); skeleton, status and breathing stay smooth', () => {
    expect(css).toMatch(/--animate-loader: idx-spin var\(--idx-motion-loader-period\) steps\(12\) infinite/);
    expect(css).toMatch(/--animate-loader-list: idx-breathe var\(--idx-motion-loader-list\) steps\(6\) infinite/);
    for (const name of ['skeleton', 'pulse-status', 'loader-breathe']) expect(css).toMatch(new RegExp(`--animate-${name}: [^;]*var\\(--ease-standard\\) infinite`));
  });
  it('reduced motion: a loader breathes forever instead of freezing into an arc (a quiet one stays still)', () => {
    expect(reducedBlock).toMatch(/\[data-loader-mark\]:not\(\[data-loader-mark="quiet"\]\)\s*\{[^}]*animation-name: idx-breathe !important[^}]*animation-iteration-count: infinite !important/);
  });
  it('IDX-942: a quiet loader (work not visibly going on) does not move at all and is faint', () => {
    const { container } = render(<><Loader quiet /><StatusGlyph kind="working" label="w" quiet /><StatusGlyph kind="running" label="r" quiet /></>);
    const marks = [...container.querySelectorAll('[data-loader-mark]')];
    expect(marks.map((m) => m.getAttribute('data-loader-mark'))).toEqual(['quiet', 'quiet', 'quiet']);
    for (const m of marks) {
      expect(m.getAttribute('class')).not.toMatch(/animate-/);
      expect(m.getAttribute('class')).toContain('opacity-(--idx-effect-disabled-opacity)');
    }
    expect(container.querySelectorAll('[data-glyph][data-quiet]')).toHaveLength(2);
  });
  it('IDX-942: only a working mark ever moves; every settled glyph is still', () => {
    const settled = ['idle', 'done', 'error', 'unread', 'input', 'plan', 'approval', 'approval-safe', 'approval-serious', 'answer', 'limit'] as const;
    const { container } = render(<>{settled.map((k) => <StatusGlyph key={k} kind={k} label={k} />)}<StatusGlyph kind="idle" label="stopped" hollow /></>);
    expect(container.querySelectorAll('[class*="animate-"]')).toHaveLength(0);
  });
  it('IDX-942: one spinner style: no component turns an icon with animate-spin (they use the Loader)', async () => {
    const { readdirSync, statSync } = await import('node:fs');
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(n) && !/\.test\./.test(n) && /animate-spin\b/.test(readFileSync(p, 'utf8'))) hits.push(p.slice(root.length));
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
