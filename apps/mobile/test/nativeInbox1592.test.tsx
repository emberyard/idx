import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Project, Session } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { ProjectDetail } from '../src/screens/ProjectDetail';
import { ProjectsScreen } from '../src/screens/Projects';
import { useApp } from '../src/store';

/** IDX-1592 (lane M1): the native Inbox and lists reach the web phone app: Needs the Mac marks, put-away fold with Wake, project states. */
const now = Date.now();
const M = PHONE_REMOTE.app.needsMac;
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p1', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: now - 1000, ...over } as unknown as Session);
const project = (id: string, over: Partial<Project> = {}): Project => ({ id, name: id, path: `/x/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false, ...over } as unknown as Project);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p1', kind, since } as unknown as Attention);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const terminal = { terminalId: 't1' } as unknown as Session['handoff'];

beforeEach(() => {
  useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, v2: true, route: { name: 'inbox' }, cards: {}, profiles: [], inboxQuery: '',
    projects: [project('p1')], attention: [], snoozes: [],
    sessions: {
      w: session('w', { status: 'working', kind: 'claude', handoff: terminal, permissionMode: 'bypass' as Session['permissionMode'] }),
      d: session('d', { lastEventAt: now - 5000 }),
      t: session('t', { kind: 'gemini', handoff: terminal, lastEventAt: now - 6000 }),
    } });
});

describe('Needs the Mac marks (phone-core mac-only)', () => {
  it('marks a terminal chat in the Inbox lists and not an ordinary one', async () => {
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('chat-w-mac')).toHaveTextContent(M.line(M.short.mode));
    expect(screen.getByTestId('chat-t-mac')).toHaveTextContent(M.line(M.short.terminal));
    expect(screen.queryByTestId('chat-d-mac')).toBeNull();
  });
  it('marks it on the project page too', async () => {
    await render(wrap(<ProjectDetail id="p1" />));
    expect(screen.getByTestId('chat-t-mac')).toHaveTextContent(M.line(M.short.terminal));
    expect(screen.queryByTestId('chat-d-mac')).toBeNull();
  });
});

describe('Put-away fold', () => {
  it('is closed until opened, says when it comes back and wakes with one 44 pt button', async () => {
    const calls: string[] = [];
    const conn = { call: jest.fn(async (m: string) => { calls.push(m); return []; }) } as unknown as Connection;
    useApp.setState({ snoozes: [{ sessionId: 'd', projectId: 'p1', wakeAt: null, since: 1 }] as never });
    await render(wrap(<InboxV2 conn={conn} />));
    expect(screen.getByTestId('putaway-fold')).toHaveTextContent(PHONE_WORDS.putAway.row(1));
    expect(screen.queryByTestId('away-d')).toBeNull();
    await fireEvent.press(screen.getByTestId('putaway-fold'));
    expect(screen.getByTestId('away-d')).toHaveTextContent(PHONE_WORDS.putAway.untilReply, { exact: false });
    await fireEvent.press(screen.getByTestId('away-wake-d'));
    await waitFor(() => expect(calls).toContain('snooze.wake'));
    await waitFor(() => expect(useApp.getState().snoozes).toHaveLength(0));
  });
  it('is on the project page, and a chat that needs you is never put away', async () => {
    useApp.setState({ snoozes: [{ sessionId: 'd', projectId: 'p1', wakeAt: null, since: 1 }, { sessionId: 'w', projectId: 'p1', wakeAt: null, since: 1 }] as never, attention: [attn('w', 'permission', 1)] });
    await render(wrap(<ProjectDetail id="p1" />));
    expect(screen.getByTestId('putaway-fold')).toHaveTextContent(PHONE_WORDS.putAway.row(1));
    expect(screen.queryByTestId('chat-d')).toBeNull();
    expect(screen.getByTestId('chat-w')).toBeTruthy();
  });
});

describe('Projects list states', () => {
  it('shows a loading state, not an empty one, before the first lists, and offline says so', async () => {
    useApp.setState({ homeLoaded: false, conn: 'connecting' });
    await render(wrap(<ProjectsScreen />));
    expect(screen.getByTestId('projects-loading')).toBeTruthy();
    expect(screen.queryByTestId('projects-empty')).toBeNull();
    useApp.setState({ conn: 'offline' });
    expect(await screen.findByTestId('projects-offline')).toBeTruthy();
  });
  it('counts unread replies in words and lists the chats with no project as one row', async () => {
    useApp.setState({
      projects: [project('p1'), project('q', { quick: true } as Partial<Project>)],
      sessions: { d: session('d'), n: session('n', { projectId: 'q' }) }, attention: [attn('d', 'done', 2)],
    });
    await render(wrap(<ProjectsScreen />));
    expect(screen.getByTestId('project-p1').props.accessibilityLabel).toContain(PHONE_REMOTE.app.unreadCount(1));
    expect(screen.getByTestId('quick-chats-q')).toBeTruthy();
  });
});
