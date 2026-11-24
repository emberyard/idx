import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { Select } from './Select';

const options = [{ id: 'main', label: 'main' }, { id: 'dev', label: 'dev' }, { id: 'docs', label: 'docs' }, { id: 'lock', label: 'locked', disabled: true }];
function Host({ onChange }: { onChange?: (v: string) => void }) {
  const [v, setV] = useState<string | null>('main');
  return <Select label="Branch" value={v} onValueChange={(n) => { setV(n); onChange?.(n); }} options={options} emptyText="No branches" />;
}
it('is a combobox button that opens a listbox with ArrowDown and chooses with Enter', async () => {
  const user = userEvent.setup();
  render(<Host />);
  const trigger = screen.getByRole('combobox', { name: 'Branch main' });
  expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('listbox', { name: 'Branch' })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(trigger).toHaveTextContent('dev');
  expect(trigger).toHaveAccessibleName('Branch dev');
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(trigger).toHaveFocus();
});
it('keeps focus on the trigger and points at the active option', async () => {
  const user = userEvent.setup();
  render(<Host />);
  const trigger = screen.getByRole('combobox');
  await user.click(trigger);
  expect(trigger).toHaveFocus();
  expect(trigger.getAttribute('aria-activedescendant')).toMatch(/-opt-main$/);
  await user.keyboard('{End}');
  expect(trigger.getAttribute('aria-activedescendant')).toMatch(/-opt-docs$/); // the locked option is skipped
});
it('jumps by type-ahead, and Esc closes and gives the focus back', async () => {
  const user = userEvent.setup();
  render(<Host />);
  const trigger = screen.getByRole('combobox');
  await user.click(trigger);
  await user.keyboard('do');
  expect(trigger.getAttribute('aria-activedescendant')).toMatch(/-opt-docs$/);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(trigger).toHaveFocus();
});
it('keeps an invalid select at the caller width, with the arrow inside the button', () => {
  render(<div className="flex flex-col items-start"><Select label="Branch" value="main" onValueChange={() => {}} options={options} emptyText="No branches" invalid className="w-56" /></div>);
  const trigger = screen.getByRole('combobox', { name: 'Branch main' });
  expect(trigger).toHaveAccessibleName('Branch main');
  expect(trigger).toHaveAttribute('aria-invalid', 'true');
  expect(trigger.querySelector('svg')).not.toBeNull();
  expect(trigger.className).toMatch(/\bw-full\b/);
  expect(trigger.className).not.toMatch(/\bw-56\b/);
  expect(trigger.parentElement?.className).toMatch(/\bw-56\b/);
  expect(trigger.parentElement?.className).toMatch(/max-w-full/);
});
it('puts a width class on the box and a face class on the button', () => {
  render(<Select label="Branch" value="main" onValueChange={() => {}} options={options} emptyText="No branches" className="w-56 type-code" triggerClassName="type-code" />);
  const trigger = screen.getByRole('combobox', { name: 'Branch main' });
  expect(trigger.className).toMatch(/\btype-code\b/);
  expect(trigger.className).not.toMatch(/\btype-ui\b/);
  expect(trigger.className).not.toMatch(/\bw-56\b/);
  expect(trigger.parentElement?.className).toMatch(/\bw-56\b/);
  expect(trigger.parentElement?.className).not.toMatch(/\btype-code\b/);
});
it('marks the chosen option with a tick and has the shared ring, edge and disabled opacity', async () => {
  const user = userEvent.setup();
  render(<Host />);
  const trigger = screen.getByRole('combobox');
  expect(trigger.className).toMatch(/\bfocus-ring\b/);
  expect(trigger.className).toMatch(/aria-invalid:border-danger-text/);
  expect(trigger.className).toMatch(/disabled:opacity-\(--idx-effect-disabled-opacity\)/);
  await user.click(trigger);
  expect(screen.getByRole('option', { name: 'main' }).querySelector('svg')).not.toBeNull();
  expect(screen.getByRole('option', { name: 'dev' }).querySelector('svg')).toBeNull();
});

it('does not commit a disabled option, and a space stays inside a type-ahead word', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  function Locked() {
    const [v, setV] = useState<string | null>('lock');
    return <Select label="Branch" value={v} onValueChange={(n) => { setV(n); onChange(n); }} options={options} emptyText="No branches" />;
  }
  const { unmount } = render(<Locked />);
  const trigger = screen.getByRole('combobox', { name: (n) => n.startsWith('Branch') });
  await user.click(trigger);
  expect(trigger.getAttribute('aria-activedescendant') ?? '').not.toMatch(/-opt-lock$/);
  await user.keyboard('{Enter}');
  expect(onChange).not.toHaveBeenCalledWith('lock');
  unmount();

  render(<Select label="Branch" value={null} onValueChange={() => {}} options={[{ id: 'dev', label: 'dev' }, { id: 'dev docs', label: 'dev docs' }]} emptyText="None" />);
  const box = screen.getByRole('combobox', { name: 'Branch' });
  await user.click(box);
  await user.keyboard('dev ');
  expect(box).toHaveAttribute('aria-expanded', 'true');
  expect(box.getAttribute('aria-activedescendant') ?? '').toMatch(/dev docs$/);
});
