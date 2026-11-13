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
  expect(screen.getByRole('searchbox', { name: 'Find' }).className).toMatch(/\bh-full\b/);
});
it('draws the ring on its frame, and a loader while it searches', () => {
  const { container } = render(<SearchField label="Find" value="" onValueChange={() => {}} loading />);
  expect(container.querySelector('[data-kit="search-field"]')!.className).toMatch(/\bfocus-ring-within\b/);
  expect(container.querySelector('[data-loader-mark]')).not.toBeNull();
});
