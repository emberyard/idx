import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { SearchField } from './SearchField';

function Host({ onEsc }: { onEsc?: () => void }) {
  const [v, setV] = useState('abc');
  return <div onKeyDown={(e) => { if (e.key === 'Escape') onEsc?.(); }}><SearchField label="Search chats" value={v} onValueChange={setV} /></div>;
}
it('Esc clears a non-empty box and stops there; on an empty box it bubbles', async () => {
  const user = userEvent.setup();
  const onEsc = vi.fn();
  render(<Host onEsc={onEsc} />);
  const box = screen.getByRole('searchbox', { name: 'Search chats' });
  await user.click(box);
  await user.keyboard('{Escape}');
  expect((box as HTMLInputElement).value).toBe('');
  expect(onEsc).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  expect(onEsc).toHaveBeenCalledTimes(1);
});
it('shows a named clear button only with text, and clearing puts focus back in the box', async () => {
  const user = userEvent.setup();
  render(<Host />);
  await user.click(screen.getByRole('button', { name: 'Clear' }));
  expect(screen.getByRole('searchbox')).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
});
it('the search box fills the field so the hit target is the control, not the text line', () => {
  render(<SearchField label="Find" value="" onValueChange={() => {}} size="sm" />);
  // IDX-1483: h-full against the field's min-height resolves to the line height (measured 17 px in a 28 px box); self-stretch fills it.
  const c = screen.getByRole('searchbox', { name: 'Find' }).className;
  expect(c).toMatch(/\bself-stretch\b/);
  expect(c).not.toMatch(/\bh-full\b/);
});
it('Escape still clears when the caller handles keys, and input props cannot replace the field', async () => {
  const user = userEvent.setup();
  const onKeyDown = vi.fn();
  const inputKey = vi.fn();
  const onValueChange = vi.fn();
  render(<SearchField label="Find" value="hi" onValueChange={onValueChange} onKeyDown={onKeyDown} inputProps={{ 'data-browser-search': '', onKeyDown: inputKey, value: 'nope' }} />);
  const box = screen.getByRole('searchbox', { name: 'Find' }) as HTMLInputElement;
  expect(box).toHaveAttribute('data-browser-search', '');
  expect(box.value).toBe('hi');
  await user.click(box);
  await user.keyboard('{Escape}');
  expect(onValueChange).toHaveBeenCalledWith('');
  expect(onKeyDown).not.toHaveBeenCalled();
  expect(inputKey).not.toHaveBeenCalled();
});
it('an empty box still delivers Escape to the caller', async () => {
  const user = userEvent.setup();
  const onKeyDown = vi.fn();
  render(<SearchField label="Find" value="" onValueChange={() => {}} onKeyDown={onKeyDown} />);
  await user.click(screen.getByRole('searchbox', { name: 'Find' }));
  await user.keyboard('{Escape}');
  expect(onKeyDown).toHaveBeenCalledTimes(1);
});
it('draws the ring on its frame, and a loader while it searches', () => {
  const { container } = render(<SearchField label="Find" value="" onValueChange={() => {}} loading />);
  expect(container.querySelector('[data-kit="search-field"]')!.className).toMatch(/\bfocus-ring-within\b/);
  expect(container.querySelector('[data-loader-mark]')).not.toBeNull();
});
