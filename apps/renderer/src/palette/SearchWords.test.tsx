import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALL_CHATS, PROJECTS_PAGE, SEARCH } from '#config';
import { AllChatsPage } from '../browse/AllChatsPage';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) };
const sessions = { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Write launch post' }) };

describe('IDX-1497 search says how it matches and what it does not search', () => {
  it('⌘K: while typing, the footer says how words match; an empty result says what is not searched', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, activeProjectId: 'p1', projects, sessions } });
    expect(screen.queryByTestId('palette-how')).toBeNull();
    const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
    await user.type(input, 'launch');
    expect(screen.getByTestId('palette-how')).toHaveTextContent(SEARCH.copy.howItMatches);
    await user.clear(input);
    await user.type(input, 'qqqqqq');
    expect(screen.getByTestId('palette-empty')).toHaveTextContent(SEARCH.copy.notSearched);
  });

  it('All chats: one quiet way to the chats run in terminals and other apps; a search with no hit says what is not searched', async () => {
    const { user, store } = renderWithIdx(<AllChatsPage />, {
      state: { recentLoad: { status: 'ready', error: null }, projects, sessions, view: 'chats', chatsFor: null },
    });
    await user.type(screen.getByRole('searchbox', { name: ALL_CHATS.copy.search }), 'zzqqzz');
    expect(await screen.findByText(SEARCH.copy.notSearched)).toBeInTheDocument();
    await user.click(screen.getByTestId('all-chats-past'));
    expect(screen.getByTestId('all-chats-past')).toHaveTextContent(PROJECTS_PAGE.chatFilters.saved);
    expect(store.getState()).toMatchObject({ view: 'projects', projectsTab: 'past' });
  });
});
