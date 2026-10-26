import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { WaitingMark } from './StatusGlyph';

it('IDX-577: the diamond comes with its number, and nothing at all for zero', () => {
  const { container, rerender } = render(<WaitingMark count={3} />);
  expect(screen.getByRole('img', { name: '3 need you' })).toBeInTheDocument();
  expect(screen.getByText('3')).toBeInTheDocument();
  rerender(<WaitingMark count={1} label="Needs you" />);
  expect(screen.getByRole('img', { name: 'Needs you' })).toBeInTheDocument();
  expect(screen.getByText('1')).toBeInTheDocument();
  rerender(<WaitingMark count={0} />);
  expect(container).toBeEmptyDOMElement();
});

it('ticket 591: the glyph shape can be set, plain approval otherwise', () => {
  const { rerender } = render(<WaitingMark count={2} glyph="approval-serious" />);
  expect(screen.getByRole('img')).toHaveAttribute('data-glyph', 'approval-serious');
  rerender(<WaitingMark count={2} />);
  expect(screen.getByRole('img')).toHaveAttribute('data-glyph', 'approval');
});
