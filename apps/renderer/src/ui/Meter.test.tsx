import { ACCOUNTS } from '#config';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Meter, meterState, SegmentedMeter } from './Meter';

it('is a meter with value, bounds and spoken text', () => {
  render(<Meter value={91} label="Weekly" valueText="91% used, resets 14:00" />);
  const m = screen.getByRole('meter', { name: 'Weekly' });
  expect(m).toHaveAttribute('aria-valuenow', '91');
  expect(m).toHaveAttribute('aria-valuemin', '0');
  expect(m).toHaveAttribute('aria-valuemax', '100');
  expect(m).toHaveAttribute('aria-valuetext', '91% used, resets 14:00, near the limit');
  expect(m.querySelector('[data-meter-state]')).toHaveTextContent('Near');
});
it('turns amber at the shared near threshold, and a percent of 100 is still only near', () => {
  expect(ACCOUNTS.usage.warnAtPercent).toBe(80);
  expect(meterState(79)).toBe('ok');
  expect(meterState(ACCOUNTS.usage.warnAtPercent)).toBe('near');
  expect(meterState(100)).toBe('near');
  expect(meterState(null)).toBe('unknown');
  const { container, rerender } = render(<Meter value={85} label="L" />);
  expect(container.querySelector('[data-meter-fill]')!.className).toMatch(/\bbg-attn\b/);
  expect(screen.getByRole('meter', { name: 'L' })).toHaveAttribute('aria-valuetext', '85%, near the limit');
  rerender(<Meter value={100} label="L" />);
  expect(container.querySelector('[data-meter-fill]')!.className).toMatch(/\bbg-attn\b/);
  expect(screen.queryByText('Limit')).toBeNull();
  expect(screen.getByText('Near')).toBeInTheDocument();
  rerender(<Meter value={100} label="L" tone="reached" />);
  expect(container.querySelector('[data-meter-fill]')!.className).toMatch(/\bbg-danger\b/);
  expect(screen.getByText('Limit')).toBeInTheDocument();
  expect(screen.getByRole('meter', { name: 'L' })).toHaveAttribute('aria-valuetext', '100%, limit reached');
  rerender(<Meter value={20} label="L" />);
  expect(container.querySelector('[data-meter-fill]')!.className).toMatch(/\bbg-foreground\b/);
  expect(container.querySelector('[data-meter-state]')).toBeNull();
  rerender(<Meter value={null} label="L" valueText="Not reported" />);
  const m = screen.getByRole('meter');
  expect(m).not.toHaveAttribute('aria-valuenow');
  expect(m).toHaveAttribute('data-state', 'unknown');
  expect(m).toHaveAttribute('aria-valuetext', 'Not reported');
});
it('a neutral tone stays ink even at 100', () => {
  const { container } = render(<Meter tone="neutral" value={100} label="Checklist" />);
  const m = screen.getByRole('meter', { name: 'Checklist' });
  expect(m).toHaveAttribute('data-state', 'neutral');
  expect(m).toHaveAttribute('aria-valuenow', '100');
  expect(container.querySelector('[data-meter-fill]')!.className).toMatch(/\bbg-foreground\b/);
  expect(container.querySelector('[data-meter-fill]')!.className).not.toMatch(/bg-danger|bg-attn/);
  expect(container.querySelector('[data-meter-state]')).toBeNull();
});
it('the fill never animates (no transition on the fill)', () => {
  const { container } = render(<Meter value={50} label="L" />);
  expect(container.querySelector('[data-meter-fill]')!.className).not.toMatch(/transition|animate/);
});
it('the bar is 4 high and the ring is a 16 ring with the value as its arc', () => {
  const { container, rerender } = render(<Meter value={50} label="L" />);
  expect(container.querySelector('[data-meter-track]')!.className).toMatch(/\bh-1\b/);
  rerender(<Meter variant="ring" value={50} label="L" />);
  const ring = screen.getByRole('meter');
  expect(ring.getAttribute('class')).toMatch(/\bsize-icon\b/);
  expect(ring.querySelectorAll('circle')[1]).toHaveAttribute('stroke-dasharray', '50 100');
});
it('a segmented meter is one meter per plan window', () => {
  render(<SegmentedMeter label="Plan" segments={[{ id: 's', label: 'Session', value: 10 }, { id: 'w', label: 'Weekly', value: null }]} />);
  expect(screen.getAllByRole('meter')).toHaveLength(2);
  expect(screen.getByRole('group', { name: 'Plan' })).toBeInTheDocument();
});
