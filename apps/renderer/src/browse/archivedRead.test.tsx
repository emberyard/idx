import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AllChatsPage } from './AllChatsPage';
import { useOutsideIndex } from './outside';

/** ticket 1946: looking at an archived chat never restores it, whichever way it is opened. */
const WRITES = ['session.unarchive', 'project.unarchive', 'project.open', 'session.resume', 'session.send'];
const live = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
const gone = makeProject({ id: 'p2', name: 'old', kind: 'repo', path: '/code/old', archived: true });
const chat = makeSession({ id: 'a1', projectId: 'p1', title: 'Quokka notes', archived: true });
const inGone = makeSession({ id: 'a2', projectId: 'p2', title: 'In an archived project' });
const said = makeMessage({ id: 'm1', sessionId: 'a1', role: 'user', parts: [textPart('the quokka budget')] });
const host = () => createFakeHost({
  'session.list': (p: { includeArchived?: boolean }) => (p.includeArchived ? [chat, inGone] : []),
  'project.list': (p: { includeArchived?: boolean }) => (p.includeArchived ? [live, gone] : [live]),
  'session.messages': () => ({ messages: [said], pendingPermissions: [] }),
} as never);

describe('ticket 1946 archived chats are read, never restored', () => {
  it.each([['a chat the window holds as archived', 'p1', 'a1', { a1: chat }], ['a chat the window does not hold', 'p1', 'a1', {}], ['a chat of an archived project', 'p2', 'a2', {}]])('%s', async (_name, projectId, sessionId, sessions) => {
    const client = host();
    const store = createIdxStore('w1', { projects: { p1: live }, sessions, windowProjectIds: ['p1'] });
    const actions = createActions(client, store);
    await actions.openChat(projectId, sessionId);
    expect(store.getState().archivedRead).toEqual({ projectId, sessionId });
    store.setState({ archivedRead: null });
    await actions.revealMessage({ projectId, sessionId, messageId: 'm1', ts: said.ts });
    expect(store.getState().archivedRead).toMatchObject({ sessionId, messageId: 'm1' });
    expect(client.calls.filter((c) => WRITES.includes(c.method))).toEqual([]);
  });

  it('All chats lists it last and marked; Return reads it; only Restore unarchives', async () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    const client = host();
    const open = makeSession({ id: 'c1', projectId: 'p1', title: 'Live chat' });
    const { user, store } = renderWithIdx(<AllChatsPage />, { client, state: { recentLoad: { status: 'ready', error: null }, projects: { p1: live }, sessions: { c1: open }, chatsStartFilter: null } });
    const list = () => screen.getByRole('listbox', { name: 'All chats' });
    await waitFor(() => expect([...list().querySelectorAll('[data-all-chat]')].map((e) => e.getAttribute('data-all-chat'))).toEqual(['c1', 'a1', 'a2']));
    const row = list().querySelector<HTMLElement>('[data-all-chat="a1"]')!;
    expect(row).toHaveTextContent('Archived');
    await user.type(screen.getByRole('searchbox'), 'quokka');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().archivedRead).toMatchObject({ sessionId: 'a1' }));
    expect(client.calls.filter((c) => WRITES.includes(c.method))).toEqual([]);
    await user.click(within(list().querySelector<HTMLElement>('[data-all-chat="a1"]')!).getByTestId('all-chats-restore'));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.unarchive')).toBe(true));
  });
});
