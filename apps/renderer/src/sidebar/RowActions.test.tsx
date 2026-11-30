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
