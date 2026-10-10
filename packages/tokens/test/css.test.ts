import { describe, expect, it } from 'vitest';
import { toCss } from '../src/css.ts';

describe('toCss', () => {
  const css = toCss();
  it('emits light, explicit dark and system-dark blocks', () => {
    expect(css).toContain(':root,\n[data-theme="light"] {');
    expect(css).toContain('[data-theme="dark"] {');
    expect(css).toContain('@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {');
  });
  it('puts the dark accent in the dark block', () => {
    const dark = css.slice(css.indexOf('[data-theme="dark"] {'));
    expect(dark).toContain('--idx-primary: oklch(0.57 0.16 277);');
  });
  it('resets the Tailwind palette and maps semantic roles', () => {
    expect(css).toContain('--color-*: initial;');
    expect(css).toContain('--color-background: var(--idx-background);');
    expect(css).toContain('--spacing-control: var(--idx-size-control);');
    expect(css).toContain('--radius-control: var(--idx-radius-control);');
    expect(css).toContain('--text-sm--line-height: var(--idx-leading-sm);');
    expect(css).toContain('--breakpoint-wide: 1000px;');
  });
  it('exposes the unprefixed contract variables the terminal subsystem reads', () => {
    for (const name of ['code-background', 'code-foreground', 'terminal-selection', 'error', 'success',
      'warning', 'info', 'font-mono', 'text-code', 'control-radius', 'background', 'foreground', 'muted-foreground',
      'border', 'accent', 'space-2', 'control-height', 'control-padding-x', 'icon-size', 'disabled-opacity', 'text-xs', 'text-sm']) {
      expect(css, name).toMatch(new RegExp(`\\n  --${name}: `));
    }
    expect(css).toContain('--text-code: 13px;');
    const dark = css.slice(css.indexOf('[data-theme="dark"] {'));
    expect(dark).toMatch(/--code-background: #[0-9a-f]{6};/);
    expect(dark).toMatch(/--idx-ansi-bright-blue: #[0-9a-f]{6};/);
  });
  it('is stable', () => {
    expect(css).toMatchSnapshot();
  });
});
