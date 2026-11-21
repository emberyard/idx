import { PROJECTS_PAGE, COMPOSER } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WhereChip } from '../composer/WhereChip';
import { useNewChatText } from '../store/newChatText';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { RecentChats } from './RecentChats';

const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo' }) };
const chat = (id: string, projectId: string, title: string, agoMs: number, archived = false) =>
  makeSession({ id, projectId, title, titleSource: 'user', archived, lastEventAt: now - agoMs, lastActivityAt: now - agoMs });

describe('ticket 1259: New chat lists recent chats', () => {
  it('shows the five newest open chats, newest first, with project and age; archived chats stay out', async () => {
    const sessions = Object.fromEntries([
      chat('a', 'p1', 'Oldest', 9_000_000), chat('b', 'p2', 'Second', 2_000), chat('c', 'p1', 'Newest', 1_000),
      chat('d', 'p1', 'Third', 3_000), chat('e', 'p2', 'Fourth', 4_000), chat('x', 'p1', 'Archived', 10, true),
    ].map((s) => [s.id, s]));
    const { user, store } = renderWithIdx(<RecentChats />, { state: { projects, sessions } });
    const list = screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading });
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-recent-chat]'));
    expect(rows).toHaveLength(PROJECTS_PAGE.recentMax);
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Newest'), expect.stringContaining('Second'), expect.stringContaining('Third'), expect.stringContaining('Fourth'), expect.stringContaining('Oldest')]);
    expect(rows[1]).toHaveAccessibleName(/website/);
    expect(list).not.toHaveTextContent('Archived');
    await user.click(rows[0]!);
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });

  it('steps aside while the person types (the matching-chat suggestions take that place)', () => {
    renderWithIdx(<RecentChats />, { state: { projects, sessions: { c: chat('c', 'p1', 'Newest', 1_000) } } });
    expect(screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeInTheDocument();
    act(() => useNewChatText.setState({ key: 'p1', text: 'fix the build', attachments: 0 }));
    expect(screen.queryByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeNull();
    act(() => useNewChatText.setState({ key: null, text: '', attachments: 0 }));
  });

  it('shows nothing when there are no chats yet', () => {
    renderWithIdx(<RecentChats />, { state: { projects, sessions: {} } });
    expect(screen.queryByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeNull();
  });
});

describe('ticket 1259 / IDX-1207: where a started chat runs', () => {
  it('v5: says the project and the branch in quiet words, and the menu copies the branch', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'feat/upload-retry', worktree: false, dirty: false, ahead: null, behind: null, copy: false }] }) } as never);
    const { user } = renderWithIdx(<WhereChip sessionId="s1" />, { client, state: { projects, sessions: { s1: chat('s1', 'p1', 'A chat', 1_000) } } });
    await screen.findByText(/feat\/upload-retry/);
    const chip = screen.getByTestId('where-chip');
    expect(chip).toHaveTextContent('idx \u00b7 feat/upload-retry');
    expect(chip).toHaveAccessibleName(`${COMPOSER.whereMenu}: idx, ${COMPOSER.branchOnly('feat/upload-retry')}`);
    await user.click(chip);
    expect(screen.getByRole('menuitem', { name: new RegExp(COMPOSER.copyBranch) })).toBeInTheDocument();
  });

  it('v5: a project that is not a git repository shows the project alone, with no menu', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [] }) } as never);
    renderWithIdx(<WhereChip sessionId="s1" />, { client, state: { projects, sessions: { s1: chat('s1', 'p1', 'A chat', 1_000) } } });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByTestId('where-chip')).toHaveTextContent('idx');
    expect(screen.getByTestId('where-chip').tagName).toBe('SPAN');
  });
});
