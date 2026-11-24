import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Check } from './Check';

it('a disabled checkbox does not take the hover edge, and press is its own token', () => {
  const { container } = render(<Check disabled aria-label="Agree" />);
  const box = container.querySelector('[data-check] span')!;
  expect(box.className).toMatch(/peer-enabled:group-hover\/check:border-foreground\/40/);
  expect(box.className).toMatch(/peer-checked:peer-enabled:group-hover\/check:border-primary/);
  expect(box.className).toMatch(/peer-enabled:group-active\/check:/);
  expect(box.className).not.toMatch(/(^|\s)group-hover\/check:/);
});
