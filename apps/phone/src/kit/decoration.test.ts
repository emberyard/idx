import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** IDX-1185 web styles: the phone stylesheet stays inside the direction limits. */
const css = readFileSync(join(import.meta.dirname, '../styles.css'), 'utf8');

describe('phone decoration guard', () => {
  it('keeps one infinite animation, the live line', () => {
    expect(css.match(/infinite/g) ?? []).toHaveLength(1);
  });
  it('uses only weights 400 and 600', () => {
    const weights = [...css.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1]);
    expect(weights.length).toBeGreaterThan(10);
    expect([...new Set(weights)].sort()).toEqual(['400', '600']);
  });
  it('has no inset rail and no coloured card border', () => {
    expect(css).not.toMatch(/box-shadow:\s*inset/);
    // IDX-1256 (DESIGN-V3): a request card carries a 3 px risk stripe at its left edge (a ::before), never a coloured border or outline.
    expect(css).not.toMatch(/\.card-(?:medium|high|serious)[^{:]*\{[^}]*(?:border|outline)[^;]*(?:idx-danger|idx-attn)/);
    expect(css).not.toMatch(/\.needs-card \{[^}]*idx-attn/);
    expect(css).not.toMatch(/\.needs-danger \{[^}]*border-left/);
    expect(css).not.toMatch(/\.sheet-(?:high|medium) \{[^}]*inset/);
  });
  it('draws the select chevron as an icon, not two gradients', () => {
    expect(css).not.toMatch(/linear-gradient\(45deg/);
    expect(css).toMatch(/\.select-chev/);
  });
  it('paints the focus ring only for :focus-visible', () => {
    expect(css).toMatch(/:focus:not\(:focus-visible\) \{ outline: none; \}/);
    expect(css).not.toMatch(/[^-]:focus \{/);
  });
  it('keeps the sheet clear of the home indicator', () => {
    expect(css).toMatch(/\.sheet \{[^}]*padding-bottom: max\(var\(--gap\), env\(safe-area-inset-bottom, 0px\)\)/);
  });
  it('drops the status halo', () => {
    expect(css).not.toMatch(/\.dot-needs \{[^}]*box-shadow/);
    expect(css).not.toMatch(/\.dot-danger \{[^}]*box-shadow/);
  });
  it('fades a scrolling list with a mask, and paints old line numbers in well ink unless the line was removed', () => {
    expect(css).not.toMatch(/linear-gradient\(to bottom, var\(--idx-background\)/);
    expect(css).toMatch(/mask-image: linear-gradient\(to bottom, transparent, var\(--idx-foreground\)/);
    expect(css).toMatch(/\.diff \.ln-old \{ color: var\(--idx-well-muted\); \}/);
    expect(css).toMatch(/\.diff \.diff-del \.ln-old \{ color: var\(--idx-danger-text\); \}/);
    expect(css).toMatch(/\.bar-title \.pr-chip \{[^}]*min-height: var\(--touch\)/);
    expect(css).toMatch(/\.bar-title \.pr-chip \{[^}]*font-size: var\(--idx-ios-footnote\)/);
    expect(css).not.toMatch(/font-size:\s*inherit/);
  });
  it('holds with an ink button, not a red one', () => {
    expect(css).toMatch(/\.btn-hold \{[^}]*background: var\(--idx-primary\)/);
    expect(css).not.toMatch(/\.btn-hold \{[^}]*idx-danger/);
  });
});
