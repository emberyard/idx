import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';
import { RowActions } from './RowActions';

describe('ticket 1504: a project row names its All chats button', () => {
  it('the button reads "View all chats in <project>", wears the chat-list icon and runs its action', async () => {
    const run = vi.fn();
    const { user } = renderWithIdx(<RowActions label="Project actions" menuOpen={false} onMenuOpenChange={() => undefined} entries={() => []} find={{ label: 'View all chats in w2-rc', run }} />);
    const btn = screen.getByRole('button', { name: 'View all chats in w2-rc' });
    expect(btn).toHaveAttribute('data-row-find');
    expect(btn.querySelector('svg')?.getAttribute('class')).toContain('lucide-messages-square');
    await user.click(btn);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('IDX-1557: the per-project New chat mark', () => {
  const props = { label: 'Project actions', menuOpen: false, onMenuOpenChange: () => undefined, entries: () => [], newChat: { label: 'New chat in w2-rc', run: () => undefined } };
  it('is a message-with-plus mark, named from its label, and runs its action', async () => {
    const run = vi.fn();
    const { user } = renderWithIdx(<RowActions inRow {...props} newChat={{ label: 'New chat in w2-rc', run }} />);
    const btn = screen.getByRole('button', { name: 'New chat in w2-rc' });
    expect(btn.querySelector('svg')?.getAttribute('class')).toContain('lucide-message-square-plus');
    await user.click(btn);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('ticket 1734: newChatAlways keeps it outside every hover reveal, at full strength', () => {
    renderWithIdx(<RowActions inRow newChatAlways {...props} />);
    const btn = screen.getByTestId('row-new-chat');
    expect(btn.closest('[data-reveal]')).toBeNull();
    expect(btn.closest('[data-always-new-chat]')).not.toBeNull();
    // the other actions reveal on their own
    expect(screen.getByRole('button', { name: 'Project actions' }).closest('[data-reveal]')).not.toBeNull();
  });
});

