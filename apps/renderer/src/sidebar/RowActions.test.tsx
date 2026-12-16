import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';
import { RowActions } from './RowActions';

describe('IDX-1557: the per-project New chat mark', () => {
  const props = { label: 'Project actions', menuOpen: false, onMenuOpenChange: () => undefined, entries: () => [], newChat: { label: 'New chat in w2-rc', run: () => undefined } };
  it('is a pen mark, named from its label, and runs its action', async () => {
    const run = vi.fn();
    const { user } = renderWithIdx(<RowActions inRow {...props} newChat={{ label: 'New chat in w2-rc', run }} />);
    const btn = screen.getByRole('button', { name: 'New chat in w2-rc' });
    expect(btn.querySelector('svg')?.getAttribute('class')).toContain('lucide-square-pen');
    await user.click(btn);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('ticket 1757: the pen and the menu are two fixed cells that appear on hover, inside the reveal (nothing is always shown)', () => {
    renderWithIdx(<RowActions inRow {...props} />);
    const btn = screen.getByTestId('row-new-chat');
    expect(btn.closest('[data-reveal]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Project actions' }).closest('[data-reveal]')).not.toBeNull();
    expect(btn.closest('[data-always-new-chat]')).toBeNull();
  });
});
