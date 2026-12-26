import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { addLaunchNote, useLaunchNotes } from '../store/launchNotes';
import { useToasts } from '../ui/Toast';
import { LaunchNotes } from './LaunchNotes';

describe('ticket 1806: launch notes are one quiet line in Home, not toasts', () => {
  it('shows a note as a list item, runs its action, and can be dismissed', () => {
    useToasts.setState({ items: [] }); useLaunchNotes.setState({ notes: [] });
    let ran = 0;
    renderWithIdx(<LaunchNotes />, {});
    expect(screen.queryByTestId('launch-notes')).toBeNull();
    act(() => { addLaunchNote({ id: 'a', text: '2 empty chats archived', action: { label: 'View', onClick: () => { ran += 1; } } }); addLaunchNote({ id: 'b', text: 'New things are on' }); });
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    act(() => screen.getByRole('button', { name: 'View' }).click());
    expect(ran).toBe(1);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    act(() => screen.getByRole('button', { name: 'Dismiss' }).click());
    expect(screen.queryByTestId('launch-notes')).toBeNull();
    expect(useToasts.getState().items).toEqual([]);
  });
});
