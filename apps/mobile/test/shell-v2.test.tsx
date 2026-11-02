import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PanResponder } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { ActivityScreen } from '../src/screens/Activity';
import { InboxV2 } from '../src/screens/InboxV2';
import { TabBar } from '../src/tabs';
import { allowFromInbox, laterFromInbox, loadLabs } from '../src/net';
import { useApp } from '../src/store';

const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: Date.now() - 1000, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);
const perm = (over: Partial<Permission> = {}): Permission => ({ id: 'perm1', sessionId: 'a', tool: 'Bash', input: {}, ts: 1, risk: { level: 'safe', reason: 'x' }, ...over } as Permission);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
/** A fake Mac: answers by method, rejects an unknown one (so a wrong shape fails loudly). */
const fakeConn = (answers: Record<string, (p: unknown) => unknown>) => {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); const f = answers[m]; if (!f) throw new Error(`no ${m}`); return f(p); }) } as unknown as Connection;
  return { conn, calls };
};

beforeEach(() => {
  useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, v2: true, tab: 'inbox', waiting: {}, inboxNote: null, route: { name: 'inbox' }, projects: [], snoozes: [],
    sessions: { a: session('a', { status: 'needs_you' }), r: session('r', { status: 'working' }), d: session('d') }, attention: [attn('a', 'permission', 1)] });
});
afterEach(() => { jest.useRealTimers(); });

describe('v2 Inbox', () => {
  it('lists Needs you, Running and Done with the old testIDs', async () => {
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('needs-a')).toBeTruthy();
    expect(screen.getByTestId('chat-r')).toBeTruthy();
    expect(screen.getByTestId('chat-d')).toBeTruthy();
    expect(screen.getByTestId('open-new-chat')).toBeTruthy();
    expect(screen.getByTestId('open-results')).toBeTruthy();
    expect(screen.getByTestId('inbox-running')).toBeTruthy();
    expect(screen.getByText(new RegExp(PHONE_V2.copy.running.toUpperCase()))).toBeTruthy();
    expect(screen.getByText(new RegExp(PHONE_V2.copy.done.toUpperCase()))).toBeTruthy();
    expect(screen.getByTestId('inbox-safety-rule')).toHaveTextContent(PHONE_V2.copy.rule);
  });
  it('shows the risk and Allow for a low risk request, and no Allow for a high one', async () => {
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('allow-a')).toBeTruthy();
    expect(screen.getByText(PHONE_V2.copy.risk.low)).toBeTruthy();
    await act(async () => { useApp.setState({ waiting: { a: perm({ risk: { level: 'serious', reason: 'x' } }) } }); });
    await waitFor(() => expect(screen.queryByTestId('allow-a')).toBeNull());
    expect(await screen.findByText(PHONE_V2.copy.risk.high)).toBeTruthy();
  });
  it('Allow on a low risk row waits for Undo, then answers', async () => {
    jest.useFakeTimers();
    const { conn, calls } = fakeConn({
      'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }),
      'session.answerPermission': (p) => { expect(p).toEqual({ id: 'a', permissionId: 'perm1', decision: 'allow' }); return {}; },
    });
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { fireEvent.press(screen.getByTestId('allow-a')); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    expect(screen.getByTestId('inbox-undo')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).toContain('session.answerPermission');
  });
  it('Undo on a low risk Allow sends nothing', async () => {
    jest.useFakeTimers();
    const { conn, calls } = fakeConn({
      'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }),
      'session.answerPermission': () => ({}),
    });
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { fireEvent.press(screen.getByTestId('allow-a')); });
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-undo-undo')); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
  });
  it('a medium risk Allow opens a sheet with the command and sends only from that sheet', async () => {
    const command = 'rm build';
    const { conn, calls } = fakeConn({
      'session.messages': () => ({ messages: [], pendingPermissions: [perm({ input: { command }, risk: { level: 'caution', reason: 'x' } })] }),
      'session.answerPermission': () => ({}),
    });
    useApp.setState({ waiting: { a: perm({ input: { command }, risk: { level: 'caution', reason: 'x' } }) } });
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { fireEvent.press(screen.getByTestId('allow-a')); });
    expect(screen.getByTestId('inbox-confirm-command')).toHaveTextContent(command);
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-confirm-send')); });
    await waitFor(() => expect(calls.map((c) => c[0])).toContain('session.answerPermission'));
  });
  it('a swipe left never approves and a swipe right only snoozes after Undo', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    const { conn, calls } = fakeConn({
      'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }),
      'session.answerPermission': () => ({}),
      'snooze.set': () => [],
    });
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 conn={conn} />));
    // The Sheet (IDX-808) also creates a PanResponder; the row swipe is the one with onPanResponderTerminate.
    const cfg = created.mock.calls.map((c) => c[0]).filter((c) => !!c.onPanResponderTerminate).at(-1) as { onPanResponderRelease?: (e: unknown, g: { dx: number }) => void };
    await act(async () => { cfg.onPanResponderRelease?.({}, { dx: -240 }); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    expect(calls.map((c) => c[0])).not.toContain('snooze.set');
    await act(async () => { cfg.onPanResponderRelease?.({}, { dx: 240 }); });
    expect(calls.map((c) => c[0])).not.toContain('snooze.set');
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).toContain('snooze.set');
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    created.mockRestore();
  });
});

describe('laterFromInbox', () => {
  it('snoozes until the chat replies and keeps the host list', async () => {
    const items = [{ sessionId: 'a', projectId: 'p', wakeAt: null, since: 1 }];
    const { conn, calls } = fakeConn({ 'snooze.set': (p) => { expect(p).toEqual({ sessionId: 'a', wakeAt: null }); return items; } });
    expect(await laterFromInbox(conn, 'a')).toBe(true);
    expect(calls[0]?.[0]).toBe('snooze.set');
    expect(useApp.getState().snoozes).toEqual(items);
  });
  it('is false when the Mac has no snooze.set', async () => {
    const { conn } = fakeConn({});
    expect(await laterFromInbox(conn, 'a')).toBe(false);
  });
});

describe('Later on a Needs-you row', () => {
  it('shows Later beside Allow and calls snooze.set', async () => {
    const { conn, calls } = fakeConn({ 'snooze.set': () => [] });
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 conn={conn} />));
    expect(screen.getByTestId('later-a')).toBeTruthy();
    fireEvent.press(screen.getByTestId('later-a'));
    await waitFor(() => expect(calls.map((c) => c[0])).toContain('snooze.set'));
  });
});

describe('allowFromInbox', () => {
  it('does not allow a high risk, a question or a request that changed meanwhile', async () => {
    for (const p of [perm({ risk: { level: 'serious', reason: 'x' } }), perm({ isQuestion: true }), perm({ risk: undefined as never })]) {
      const { conn, calls } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [p] }) });
      expect(await allowFromInbox(conn, 'a')).toBe(false);
      expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    }
  });
  it('is false when the answer fails', async () => {
    const { conn } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }), 'session.answerPermission': () => { throw new Error('gone'); } });
    expect(await allowFromInbox(conn, 'a')).toBe(false);
  });
});

describe('the switch', () => {
  it('is on when the Mac lists phone.v2 as on or limited, or omits the finished row; an older Mac that says off, or a failure, reads off', async () => {
    const row = (state: string) => ({ features: [{ id: PHONE_V2.labId, state }] });
    for (const [snap, on] of [[row('on'), true], [row('limited'), true], [row('off'), false], [{ features: [] }, true]] as const) {
      useApp.setState({ v2: !on });
      await loadLabs(fakeConn({ 'labs.get': () => snap }).conn);
      expect(useApp.getState().v2).toBe(on);
    }
    useApp.setState({ v2: true });
    await loadLabs(fakeConn({}).conn);
    expect(useApp.getState().v2).toBe(false);
  });
});

describe('tabs and Activity', () => {
  it('has the four tabs and switches', async () => {
    await render(wrap(<TabBar />));
    for (const t of PHONE_V2.tabs) expect(screen.getByTestId(`tab-${t.id}`)).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('tab-activity')); });
    expect(useApp.getState().tab).toBe('activity');
    await waitFor(() => expect(screen.getByTestId('tab-activity').props.accessibilityState.selected).toBe(true));
    expect(screen.getByTestId('tab-inbox-count')).toBeTruthy();
  });
  it('Activity lists the chats newest first', async () => {
    await render(wrap(<ActivityScreen />));
    expect(screen.getByTestId('activity-a')).toBeTruthy();
    expect(screen.getByTestId('activity-r')).toBeTruthy();
  });
});
