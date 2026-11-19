import { describe, expect, it } from 'vitest';
import { toCss } from '../src/css.ts';
import { font } from '../src/tokens.ts';

describe('mono stack', () => {
  it('names real mono faces and does not end on the Courier generic', () => {
    expect(font.mono).toContain('Menlo');
    expect(font.mono).toContain('"JetBrains Mono"');
    expect(font.mono).toContain('"Roboto Mono"');
    expect(font.mono).toContain('"Droid Sans Mono"');
    expect(font.mono).not.toContain('Courier');
    expect(font.mono.endsWith('monospace')).toBe(true);
  });
});

describe('toCss', () => {
  const css = toCss();
  it('emits light, explicit dark and system-dark blocks', () => {
    expect(css).toContain(':root,\n[data-theme="light"] {');
    expect(css).toContain('[data-theme="dark"] {');
    expect(css).toContain('@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {');
  });
  it('puts the dark accent in the dark block', () => {
    const dark = css.slice(css.indexOf('[data-theme="dark"] {'));
    expect(dark).toContain('--idx-primary: oklch(0.92 0.01 85);');
  });
  it('resets the Tailwind palette and maps semantic roles', () => {
    expect(css).toContain('--color-*: initial;');
    expect(css).toContain('--color-background: var(--idx-background);');
    expect(css).toContain('--spacing-control: var(--idx-size-control);');
    expect(css).toContain('--radius-md: var(--idx-radius-md);');
    expect(css).toContain('--text-sm--line-height: var(--idx-leading-sm);');
    expect(css).toContain('--breakpoint-wide: 900px;');
  });
  it('exposes the unprefixed contract variables the terminal subsystem reads', () => {
    for (const name of ['code-background', 'code-foreground', 'terminal-selection', 'error', 'success',
      'warning', 'font-mono', 'text-code', 'control-radius', 'background', 'foreground', 'muted-foreground',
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
