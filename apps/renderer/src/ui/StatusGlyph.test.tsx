import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { StatusGlyph, type GlyphKind } from './StatusGlyph';
import { tipOf } from '../test/tooltip';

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

it('approval, input, plan and answer wear ONE mark (the filled triangle): a chat that needs you looks the same whatever it waits for (ticket 1172)', () => {
  const shapes = (['approval', 'input', 'plan', 'answer'] as const).map(shapeOf);
  expect(new Set(shapes).size).toBe(1);
  expect(shapes[0]).toMatch(/fill$/);
});
it('the three approval levels have three different shapes (low = open triangle, caution = triangle, serious = octagon)', () => {
  const [safe, caution, serious] = (['approval-safe', 'approval', 'approval-serious'] as const).map(shapeOf);
  expect(new Set([safe, caution, serious]).size).toBe(3);
  expect(safe).toMatch(/outline$/);
  expect(caution).toMatch(/fill$/);
  expect(serious!.split(':')[1]!.split(' ')).toHaveLength(8);
});
it('there is no square and no diamond any more: the question and the plan are told by their label and hover text, not by a second shape', () => {
  for (const k of ['input', 'plan'] as const) { expect(shapeOf(k)).not.toMatch(/rounded|rotate-45/); expect(tipOf(render(<StatusGlyph kind={k} label={k} />).container.querySelector('[data-glyph]')!)).toBeTruthy(); }
});
it('serious uses the danger colour, the others do not', () => {
  const cls = (k: GlyphKind) => render(<StatusGlyph kind={k} label={k} />).container.querySelector('svg')?.getAttribute('class') ?? '';
  expect(cls('approval-serious')).toMatch(/text-danger/);
  expect(cls('approval')).toMatch(/text-attn/);
  expect(cls('approval-safe')).toMatch(/text-attn/);
});
it('every kind keeps its data-glyph and a hover tooltip (the kit one, not a title)', () => {
  const { container } = render(<StatusGlyph kind="approval-serious" label="Needs you" />);
  const el = container.querySelector('[data-glyph]');
  expect(el?.getAttribute('data-glyph')).toBe('approval-serious');
  expect(el).not.toHaveAttribute('title');
  expect(tipOf(el!)).toMatch(/high-risk/);
});
