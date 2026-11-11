import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Card, CARD_VARIANTS } from './Card';

it('renders the three variants with their own fill, and only `alert` has a rail in its tone', () => {
  for (const v of CARD_VARIANTS) {
    const { container, unmount } = render(<Card variant={v} tone="danger">body</Card>);
    const el = container.querySelector('[data-kit="card"]')!;
    expect(el).toHaveAttribute('data-variant', v);
    expect(el.className).toMatch(v === 'raised' ? /\bbg-popover\b/ : /\bbg-card\b/);
    expect(el.querySelector('[data-card-rail]')?.className.includes('text-danger') ?? false).toBe(v === 'alert');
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
