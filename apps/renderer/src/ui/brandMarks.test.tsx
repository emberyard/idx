import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BRAND_COLOUR, BRAND_ICONS } from '@idx/protocol/brand-icons';
import { BrandIcon } from './BrandIcon';
import { renderWithIdx } from '../test/render';

/** IDX-1190 round 2: DeepSeek is the whale in #4D6BFE. OpenCode is the one-ink frame from opencode.ai/brand, not a letter. */
describe('IDX-1190: DeepSeek and OpenCode marks', () => {
  it('DeepSeek is the whale in the brand blue', () => {
    const icon = BRAND_ICONS.dsh;
    expect(icon.source).toBe('simple-icons');
    expect(icon.paths[0]!.length).toBeGreaterThan(80);
    expect(icon.paths[0]).not.toMatch(/M5 3h6a9/);
    expect(BRAND_COLOUR.dsh).toEqual({ kind: 'flat', fill: '#4D6BFE' });
    const { container } = render(<BrandIcon id="dsh" size="icon" />);
    const svg = container.querySelector('svg[data-brand-icon="dsh"]')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
  });
  it('OpenCode is the open frame, one ink, not a letter O', () => {
    const icon = BRAND_ICONS.opencode;
    expect(icon.paths).toEqual(['M16 6H8V18H16V6ZM20 22H4V2H20V22Z']);
    expect(BRAND_COLOUR.opencode?.kind).toBe('ink');
    const { container } = render(<BrandIcon id="opencode" size="icon" />);
    expect(container.querySelector('svg')!.getAttribute('fill')).toBe('currentColor');
  });
  it('Codex, OpenCode and DeepSeek have their own colour roles, none borrowed from another CLI', async () => {
    const { CliMark } = await import('./CliMark');
    for (const [agent, role] of [['codex', 'text-cli-codex'], ['opencode', 'text-cli-opencode'], ['dsh', 'text-cli-dsh']] as const) {
      const { container, unmount } = renderWithIdx(<CliMark agent={agent} always />);
      const cls = container.querySelector('[data-cli-mark]')!.getAttribute('class') ?? '';
      if (BRAND_COLOUR[agent]?.kind === 'ink') expect(cls).toContain(role);
      expect(cls).not.toMatch(/text-cli-(gemini|antigravity|claude)/);
      unmount();
    }
  });

  it('Kimi uses the Moonshot mark, not a letter', () => {
    expect(BRAND_ICONS.kimi.source).toBe('simple-icons');
    expect(BRAND_ICONS.kimi.paths[0]).toMatch(/^m1\.053 16\.91/);
    expect(BRAND_COLOUR.kimi?.kind).toBe('ink');
  });
});
