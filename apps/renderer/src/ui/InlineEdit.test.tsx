import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { InlineEdit } from './InlineEdit';

it('focuses and selects; Enter saves the trimmed text once', async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<InlineEdit value="old" label="Rename" onDone={done} />);
  const box = screen.getByRole('textbox', { name: 'Rename' });
  expect(box).toHaveFocus();
  expect((box as HTMLInputElement).selectionEnd).toBe(3);
  await user.keyboard('  new name  {Enter}');
  expect(done).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledWith('new name');
});
it('Esc cancels; empty or unchanged text is a cancel too', async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  const { unmount } = render(<InlineEdit value="old" label="Rename" onDone={done} />);
  await user.keyboard('changed{Escape}');
  expect(done).toHaveBeenLastCalledWith(null);
  unmount();
  render(<InlineEdit value="old" label="Rename" onDone={done} />);
  await user.keyboard('{Backspace}{Enter}');
  expect(done).toHaveBeenLastCalledWith(null);
});
it('blur saves', async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<><InlineEdit value="a" label="Rename" onDone={done} /><button type="button">x</button></>);
  await user.keyboard('b');
  await user.click(screen.getByRole('button', { name: 'x' }));
  expect(done).toHaveBeenCalledWith('b');
});
