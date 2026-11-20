import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { measure, PAIRS } from '@idx/tokens';
import { Badge } from './Badge';
import { Button } from './Button';
import { Input } from './Input';
import { StatusGlyph, type GlyphKind } from './StatusGlyph';

// IDX-588. jsdom cannot evaluate media queries, so the CSS is read from disk (Vitest runs with `css: false`).
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css'), 'utf8');
const block = (query: string) => {
  const start = css.indexOf(`@media (${query})`);
  expect(start, `@media (${query}) missing from styles.css`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error('unbalanced');
};

describe('focus ring (WCAG 1.4.11)', () => {
  it('every Button variant carries the full-strength ring, never a faded one', () => {
    for (const v of ['primary', 'outline', 'ghost', 'ghost-muted', 'secondary', 'destructive'] as const) {
      const { container, unmount } = render(<Button variant={v}>x</Button>);
      const cls = container.querySelector('button')!.className;
      // ticket 1175: one ring for every button, the `focus-ring` utility (2 px `focus`, full strength, drawn 2 px OUTSIDE the control).
      expect(cls, v).toMatch(/(^|\s)focus-ring(\s|$)/);
      expect(cls, v).not.toMatch(/ring-ring\/\d/);
      unmount();
    }
  });
  it('every button rings outside its fill (outline offset), so a fill never carries the ring', () => {
    const rule = /@utility focus-ring \{[^}]*\{[^}]*outline-offset: var\(--idx-size-focus-offset\)/.exec(css);
    expect(rule, 'the focus-ring utility draws an outline offset by the focus-offset token').not.toBeNull();
  });
  it('declares and meets 3:1 for the ring on every surface a button sits on, both themes', () => {
    const names = PAIRS.filter((p) => /focus ring/.test(p.name)).map((p) => p.name);
    for (const n of ['button focus ring (full strength) on the tab in front', 'focus ring on sidebar', 'primary button focus ring on window (offset clear of the fill)']) {
      expect(names.some((x) => x.startsWith(n)), n).toBe(true);
    }
    for (const t of ['light', 'dark'] as const) {
      for (const m of measure(t, PAIRS.filter((p) => /focus ring/.test(p.name)))) expect(m.ratio, `${t} ${m.pair.name}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('text field border (WCAG 1.4.11)', () => {
  it('Input draws its edge with the 3:1 field-border token, not the 1.6:1 input one', () => {
    const { container } = render(<Input aria-label="x" />);
    const cls = container.querySelector('input')!.className;
    expect(cls).toContain('border-field-border');
    expect(cls).not.toMatch(/border-input\b/);
  });
  it('declares the pair on window, card, sidebar and popover and meets 3:1 in both themes', () => {
    const pairs = PAIRS.filter((p) => p.name.startsWith('text field border'));
    expect(pairs.map((p) => p.name)).toEqual(['text field border on window', 'text field border on card', 'text field border on sidebar', 'text field border on popover']);
    for (const t of ['light', 'dark'] as const) for (const m of measure(t, pairs)) expect(m.ratio, `${t} ${m.pair.name}`).toBeGreaterThanOrEqual(3);
  });
});

describe('deleted lines are not failures', () => {
  it('the removed-count pair uses the diff-del token (4.5:1 text), apart from error-foreground', () => {
    const pairs = PAIRS.filter((p) => p.name.startsWith('diff removed count'));
    expect(pairs).toHaveLength(3);
    for (const p of pairs) expect(JSON.stringify(p.fg)).toContain('diff-del');
    for (const t of ['light', 'dark'] as const) for (const m of measure(t, pairs)) expect(m.ratio, `${t} ${m.pair.name}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe('forced-colors and prefers-contrast', () => {
  it('forced-colors: the focus outline is a system colour and sits outside any layer so it beats focus-visible:outline-none', () => {
    const b = block('forced-colors: active');
    expect(b).toMatch(/:focus-visible\s*\{[^}]*outline:[^;}]*solid Highlight/);
    const before = css.slice(0, css.indexOf('@media (forced-colors: active)'));
    expect(before.split('{').length - before.split('}').length, 'the media block is nested in a layer or rule').toBe(0);
  });
  it('forced-colors: status shapes and badges are redrawn in system colours, never dropped', () => {
    const b = block('forced-colors: active');
    expect(b).toMatch(/\[data-glyph-shape\][^}]*forced-color-adjust: none/);
    expect(b).toMatch(/\[data-glyph-shape="dot"\], \[data-glyph-shape="diamond"\], \[data-glyph-shape="square"\]\s*\{[^}]*background-color: CanvasText/);
    expect(b).toMatch(/\[data-glyph-shape="loader"\][^}]*color: CanvasText/);
    expect(b).toMatch(/\[data-badge\], \[data-mode-badge\]\s*\{[^}]*border:[^;}]*CanvasText/);
  });
  it('prefers-contrast: more steps borders and quiet text up to the 3:1 and body tokens', () => {
    const b = block('prefers-contrast: more');
    for (const v of ['border', 'input', 'sidebar-border', 'well-border']) expect(b).toContain(`--idx-${v}: var(--idx-field-border)`);
    expect(b).toContain('--idx-muted-foreground: var(--idx-foreground)');
    expect(b).toContain('--idx-sidebar-muted-foreground: var(--idx-sidebar-foreground)');
    expect(b).toContain('--idx-composer-placeholder: var(--idx-foreground)');
  });
  it('every status glyph keeps its own shape, a check or a cross (a shape per meaning, not a hue)', () => {
    const shapes: Record<string, string | null> = {};
    for (const kind of ['idle', 'working', 'approval', 'input', 'plan', 'done', 'error'] as GlyphKind[]) {
      const { container, unmount } = render(<StatusGlyph kind={kind} label={kind} />);
      shapes[kind] = container.querySelector('[data-glyph-shape]')?.getAttribute('data-glyph-shape') ?? (container.querySelector('svg') ? 'icon' : null);
      unmount();
    }
    expect(shapes).toEqual({ idle: 'dot', working: 'loader', approval: 'icon', input: 'icon', plan: 'icon', done: 'icon', error: 'icon' });
    const { container } = render(<StatusGlyph kind="idle" label="stopped" hollow />);
    expect(container.querySelector('[data-glyph-shape]')!.getAttribute('data-glyph-shape')).toBe('hollow');
  });
  it('Badge is selectable by the forced-colors border rule', () => {
    const { container } = render(<Badge tone="error">3</Badge>);
    expect(container.querySelector('[data-badge]')).not.toBeNull();
  });
});
