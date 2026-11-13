import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Segmented } from './Segmented';

function Host() {
  const [v, setV] = useState<string | null>('a');
  return (
    <Segmented label="Mode" value={v} onValueChange={setV} options={[
      { value: 'a', label: 'Ask' },
      { value: 'b', label: 'Off', disabled: true },
      { value: 'c', label: 'On' },
    ]} />
  );
}

it('arrow keys skip a disabled segment and Home and End jump the enabled ones', async () => {
  const user = userEvent.setup();
  render(<Host />);
  const ask = screen.getByRole('radio', { name: 'Ask' });
  const off = screen.getByRole('radio', { name: 'Off' });
  expect(ask).toHaveAttribute('aria-checked', 'true');
  expect(off).toHaveAttribute('aria-disabled', 'true');
  expect(off).toHaveAttribute('tabindex', '-1');
  ask.focus();
  await user.keyboard('{ArrowRight}');
  const on = screen.getByRole('radio', { name: 'On' });
  expect(on).toHaveAttribute('aria-checked', 'true');
  expect(on).toHaveFocus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('radio', { name: 'Ask' })).toHaveFocus();
  await user.keyboard('{End}');
  expect(on).toHaveAttribute('aria-checked', 'true');
  await user.keyboard('{Home}');
  expect(screen.getByRole('radio', { name: 'Ask' })).toHaveAttribute('aria-checked', 'true');
});
