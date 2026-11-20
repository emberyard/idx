import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Card, CARD_VARIANTS } from './Card';

it('renders the two variants with their own fill, and none has a rail (ticket 1183)', () => {
  for (const v of CARD_VARIANTS) {
    const { container, unmount } = render(<Card variant={v}>body</Card>);
    const el = container.querySelector('[data-kit="card"]')!;
    expect(el).toHaveAttribute('data-variant', v);
    expect(el.className).toMatch(v === 'raised' ? /\bbg-popover\b/ : /\bbg-card\b/);
    expect(el.querySelector('[data-card-rail]')).toBeNull();
    unmount();
  }
});
it('pads 16 by default, 12 when small, and not at all when a row card says so', () => {
  const { container, rerender } = render(<Card>x</Card>);
  expect(container.firstElementChild!.className).toMatch(/\bp-4\b/);
  rerender(<Card size="sm">x</Card>);
  expect(container.firstElementChild!.className).toMatch(/\bp-3\b/);
  rerender(<Card padded={false}>x</Card>);
  expect(container.firstElementChild!.className).not.toMatch(/\bp-[34]\b/);
});
it('is named by its title when it has one and is not a landmark otherwise', () => {
  const { rerender } = render(<Card title="Usage">x</Card>);
  expect(screen.getByRole('group', { name: 'Usage' })).toBeInTheDocument();
  rerender(<Card>x</Card>);
  expect(screen.queryByRole('group')).toBeNull();
});
it('the transcript shape is the shared chat-card shape: the transcript class, the card fill, no own radius', () => {
  const { container } = render(<Card shape="transcript" padded={false}>x</Card>);
  const el = container.querySelector('[data-kit="card"]')!;
  expect(el.className).toMatch(/\btranscript-card\b/);
  expect(el.className).toMatch(/\bbg-card\b/);
  expect(el.className).not.toMatch(/\brounded-lg\b/);
});
