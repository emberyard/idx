import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * IDX-1408: an element whose transform animation keeps filling after it ends is, in Chrome and Safari, the containing block of every
 * `position: fixed` element inside it. The one waiting request's Deny / Allow row (`.cards-solo .actions-row`, fixed above the tab bar)
 * was pinned to the card instead of the screen and covered the card's own text. An entrance (a `from`-only keyframe that moves the box)
 * ends at the resting look anyway, so it fills `backwards` only: nothing is left applied once it has played.
 */
const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');

/** Keyframes that move the box (transform) and only say where they start: entrances. */
function entranceKeyframes(): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)) {
    const [, name, body] = m as unknown as [string, string, string];
    const moves = /transform\s*:/.test(body);
    const endsSomewhere = /(^|[\s,}])(to|100%)\s*\{/.test(body);
    if (moves && !endsSomewhere) out.push(name);
  }
  return out;
}

describe('IDX-1408: an entrance animation never traps a fixed bar', () => {
  it('finds the entrances it guards (msg-in, screen-in)', () => {
    expect(entranceKeyframes()).toEqual(expect.arrayContaining(['msg-in', 'screen-in']));
  });
  it('every entrance that moves the box fills backwards only, never both / forwards', () => {
    const names = entranceKeyframes();
    const bad: string[] = [];
    for (const m of css.matchAll(/([^{}]+)\{[^{}]*?animation\s*:\s*([^;}]+)/g)) {
      const [, selector, value] = m as unknown as [string, string, string];
      const words = value.trim().split(/\s+/);
      if (!names.some((n) => words.includes(n))) continue;
      if (words.includes('both') || words.includes('forwards')) bad.push(`${selector.trim()} { animation: ${value.trim()} }`);
    }
    expect(bad).toEqual([]);
  });
});

describe('IDX-1408: the solo card does not move while it enters', () => {
  it('the card that holds the fixed answer row fades in, it does not slide', () => {
    expect(css).toMatch(/\.cards-solo \.needs-card \{ animation-name: fade-in; \}/);
    expect(css).toMatch(/@keyframes fade-in \{ from \{ opacity: 0; \} \}/);
  });
});
