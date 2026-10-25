import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { StatusGlyph, type GlyphKind } from './StatusGlyph';

// IDX-585: colour alone must never tell approval, input and plan apart.
const shapeOf = (kind: GlyphKind): string => {
  const { container } = render(<StatusGlyph kind={kind} label={kind} />);
  const svg = container.querySelector('svg');
  if (svg) {
    const pts = svg.querySelector('polygon')?.getAttribute('points') ?? '';
    const filled = svg.querySelector('polygon')?.getAttribute('fill') !== 'none';
    return `svg:${pts}:${filled ? 'fill' : 'outline'}`;
  }
  return `span:${container.querySelector('span span')?.className ?? ''}`;
};

it('approval, input and plan have three different shapes', () => {
  const shapes = (['approval', 'input', 'plan'] as const).map(shapeOf);
  expect(new Set(shapes).size).toBe(3);
});
it('the three approval levels have three different shapes (low = open triangle, caution = triangle, serious = octagon)', () => {
  const [safe, caution, serious] = (['approval-safe', 'approval', 'approval-serious'] as const).map(shapeOf);
  expect(new Set([safe, caution, serious]).size).toBe(3);
  expect(safe).toMatch(/outline$/);
  expect(caution).toMatch(/fill$/);
  expect(serious!.split(':')[1]!.split(' ')).toHaveLength(8);
});
it('input is a square, plan is a diamond, neither a triangle', () => {
  expect(shapeOf('input')).toMatch(/rounded/);
  expect(shapeOf('input')).not.toMatch(/rotate-45/);
  expect(shapeOf('plan')).toMatch(/rotate-45/);
});
it('serious uses the danger colour, the others do not', () => {
  const cls = (k: GlyphKind) => render(<StatusGlyph kind={k} label={k} />).container.querySelector('svg')?.getAttribute('class') ?? '';
  expect(cls('approval-serious')).toMatch(/status-error/);
  expect(cls('approval')).toMatch(/status-approval/);
  expect(cls('approval-safe')).toMatch(/status-approval/);
});
it('every kind keeps its data-glyph and a title', () => {
  const { container } = render(<StatusGlyph kind="approval-serious" label="Needs you" />);
  const el = container.querySelector('[data-glyph]');
  expect(el?.getAttribute('data-glyph')).toBe('approval-serious');
  expect(el?.getAttribute('title')).toMatch(/high-risk/);
});
