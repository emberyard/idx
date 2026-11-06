import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Tabs } from './Tabs';

function H() {
  const [v, setV] = useState<'unified' | 'split'>('unified');
  return <Tabs label="Diff mode" value={v} onValueChange={setV} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />;
}
it('is a tablist with arrow-key selection', async () => {
  const user = userEvent.setup();
  render(<H />);
  expect(screen.getByRole('tablist', { name: 'Diff mode' })).toBeInTheDocument();
  const unified = screen.getByRole('tab', { name: 'Unified' });
  expect(unified).toHaveAttribute('aria-selected', 'true');
  unified.focus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Split' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Split' })).toHaveFocus();
  await user.keyboard('{Home}');
  expect(screen.getByRole('tab', { name: 'Unified' })).toHaveAttribute('aria-selected', 'true');
});
