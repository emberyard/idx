import { NEEDS_YOU, PROJECTS_PAGE } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatDeck } from './NewChatDeck';

const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) };
const chat = (id: string, title: string, agoMs: number) => makeSession({ id, projectId: 'p1', title, titleSource: 'user', lastEventAt: now - agoMs, lastActivityAt: now - agoMs });

describe('ticket 1259 (large display): under the New chat box', () => {
  it('lists what needs you, task starters and the recent chats; a starter puts its sentence in the message box', async () => {
    const sessions = { a: chat('a', 'Push the branch', 60_000), b: chat('b', 'Release notes', 120_000) };
    const perm = makePermission({ id: 'pa', sessionId: 'a', tool: 'Bash', input: { command: 'git push' }, ts: now - 60_000 });
    const { user, store } = renderWithIdx(<NewChatDeck />, { state: { projects, sessions, permissions: { a: [perm] }, attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: now - 60_000 }] as never } });
    const needs = screen.getByRole('region', { name: NEEDS_YOU.label });
    expect(within(needs).getByRole('button', { name: /Push the branch/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading })).toHaveTextContent('Release notes');
    const starters = screen.getByRole('region', { name: PROJECTS_PAGE.startersHeading });
    expect(within(starters).getAllByRole('button')).toHaveLength(PROJECTS_PAGE.starters.length);
    await user.click(within(starters).getByRole('button', { name: new RegExp(`^${PROJECTS_PAGE.starters[2].label}`) }));
    expect(store.getState().composerInsert?.text).toBe(PROJECTS_PAGE.starters[2].text);
  });

  it('a terminal-only CLI draft gets no starters (there is no message box to fill); nothing at all renders nothing', () => {
    renderWithIdx(<NewChatDeck starters={false} />, { state: { projects, sessions: {} } });
    expect(document.querySelector('[data-new-chat-deck]')).toBeNull();
  });
});
