import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BRAND_COLOUR, BRAND_ICONS } from '@idx/protocol/brand-icons';
import { BrandIcon } from './BrandIcon';

/** IDX-1183: OpenCode and the DeepSeek Harness had no licensed mark bundled and drew as a plain square at 11-16 px. They show a neutral monogram (a letter drawn here), never a vendor logo. */
describe('IDX-1183: OpenCode and DeepSeek Harness marks', () => {
  for (const id of ['opencode', 'dsh'] as const) {
    it(`${id}: our own single-colour monogram, one path with an open counter, no vendor colour`, () => {
      const icon = BRAND_ICONS[id];
      expect(icon.source).toBe('idx');
      expect(icon.paths).toHaveLength(1);
      expect((icon.paths[0]!.match(/z/gi) ?? []).length).toBe(2); // an outer outline and the counter (the hole)
      expect(icon.paths[0]).not.toMatch(/^M4 2h16v20H4V2z|^M5 3h14a2 2 0 0 1 2 2/); // not the old square frame
      expect(BRAND_COLOUR[id]?.kind ?? 'none').not.toBe('flat');
      const { container } = render(<BrandIcon id={id} size="icon" />);
      const svg = container.querySelector(`svg[data-brand-icon="${id}"]`)!;
      expect(svg.getAttribute('data-brand-tone')).toBe(BRAND_COLOUR[id] ? 'colour' : 'mono');
      expect(svg.getAttribute('fill')).toBe('currentColor');
    });
  }
});
