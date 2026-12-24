import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Project, Session } from '@idx/protocol/schemas';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { ChatsScreen, ProjectScreen } from '../src/screens/Chats';
import { useApp } from '../src/store';

/** IDX-1592, ticket 1943: the chats put off for later, folded at the foot of Chats and of a project's page. */
const now = Date.now();
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p1', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: now - 1000, ...over } as unknown as Session);
const project = (id: string, over: Partial<Project> = {}): Project => ({ id, name: id, path: `/x/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false, ...over } as unknown as Project);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p1', kind, since } as unknown as Attention);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

beforeEach(() => {
  useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, v2: true, route: { name: 'chats' }, cards: {}, profiles: [],
    projects: [project('p1')], attention: [], snoozes: [],
    sessions: { w: session('w'), d: session('d', { lastEventAt: now - 5000 }) } });
});

describe('Later fold', () => {
  it('is closed until opened, says when it comes back and wakes with one 44 pt button', async () => {
    const calls: string[] = [];
    const conn = { call: jest.fn(async (m: string) => { calls.push(m); return m === 'project.cards' ? { cards: [] } : []; }) } as unknown as Connection;
    useApp.setState({ snoozes: [{ sessionId: 'd', projectId: 'p1', wakeAt: null, since: 1 }] as never });
    await render(wrap(<ChatsScreen conn={conn} />));
    expect(screen.getByTestId('putaway-fold')).toHaveTextContent(PHONE_WORDS.later.row(1));
    expect(screen.queryByTestId('away-d')).toBeNull();
    await fireEvent.press(screen.getByTestId('putaway-fold'));
    expect(screen.getByTestId('away-d')).toHaveTextContent(PHONE_WORDS.later.untilReply, { exact: false });
    await fireEvent.press(screen.getByTestId('away-wake-d'));
    await waitFor(() => expect(calls).toContain('snooze.wake'));
    await waitFor(() => expect(useApp.getState().snoozes).toHaveLength(0));
  });
  it('is on the project page, and a chat that needs you is never under Later', async () => {
    useApp.setState({ snoozes: [{ sessionId: 'd', projectId: 'p1', wakeAt: null, since: 1 }, { sessionId: 'w', projectId: 'p1', wakeAt: null, since: 1 }] as never, attention: [attn('w', 'permission', 1)] });
    await render(wrap(<ProjectScreen projectId="p1" />));
    expect(screen.getByTestId('putaway-fold')).toHaveTextContent(PHONE_WORDS.later.row(1));
    expect(screen.queryByTestId('chat-d')).toBeNull();
    expect(screen.getByTestId('chat-w')).toBeTruthy();
  });
});

