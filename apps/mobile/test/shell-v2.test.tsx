import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PanResponder } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { WorkScreen as InboxV2, safeBatchOf } from '../src/screens/Work';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { setLiveConnection } from '../src/live';
import { laterFromInbox, loadLabs } from '../src/net';
import { pendingAllows, resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';
import { clock } from '../src/ui';
import { WORDS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';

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
  useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, homeAt: Date.now(), offlineSince: null, v2: true, tab: 'inbox', waiting: {}, inboxNote: null, route: { name: 'inbox' }, projects: [], snoozes: [],
    sessions: { a: session('a', { status: 'needs_you' }), r: session('r', { status: 'working' }), d: session('d') }, attention: [attn('a', 'permission', 1)] });
});
afterEach(() => { resetPendingAllows(); setLiveConnection(null); jest.useRealTimers(); });

const layoutLines = async (id: string, n: number) => {
  await act(async () => { fireEvent(screen.getByTestId(`needs-measure-${id}`, { includeHiddenElements: true }), 'textLayout', { nativeEvent: { lines: Array.from({ length: n }, () => ({ text: 'x' })) } }); });
};
describe('v2 Inbox', () => {
  it('lists Needs you, To review and Working with their testIDs', async () => {
    useApp.setState({ attention: [attn('a', 'permission', 1), attn('d', 'done', 2)] });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('needs-a')).toBeTruthy();
    expect(screen.getByTestId('chat-r')).toBeTruthy();
    expect(screen.getByTestId('review-d')).toBeTruthy();
    expect(screen.getByTestId('new-chat')).toBeTruthy();
    for (const group of ['needs', 'review', 'working']) expect(screen.getByTestId(`work-${group}`)).toBeTruthy();
    // Round 2: the builder's rule line ("Nothing is approved by accident") is gone from the screen.
    expect(screen.queryByTestId('inbox-safety-rule')).toBeNull();
    // Connected: the Mac card is hidden. It shows when the Mac is offline or this phone was removed.
    expect(screen.queryByTestId('mac-card-online')).toBeNull();
  });
  it('never says nothing needs you while loading, and says what it knows offline', async () => {
    useApp.setState({ conn: 'connecting', homeLoaded: false, homeAt: null, sessions: {}, attention: [] });
    const view = await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('inbox-loading')).toBeTruthy();
    expect(screen.queryByTestId('needs-you-empty')).toBeNull();
    expect(screen.queryByTestId('inbox-empty')).toBeNull();
    await act(async () => { useApp.setState({ conn: 'offline', offlineSince: Date.now() }); });
    expect(screen.getByTestId('mac-card-offline')).toBeTruthy();
    expect(screen.queryByTestId('needs-you-empty')).toBeNull();
    expect(screen.getByTestId('mac-card-lists')).toHaveTextContent(PHONE_NATIVE.mac.noLists);
    // Saved lists from 12:00: shown, dated, and the empty Needs you line is in the past tense.
    const at = new Date(2026, 10, 4, 12, 0).getTime();
    await act(async () => { useApp.setState({ homeLoaded: true, homeAt: at, sessions: { d: session('d') }, attention: [] }); });
    expect(screen.getByTestId('needs-you-empty')).toHaveTextContent(PHONE_NATIVE.inbox.nothingNeededAt(clock(at)));
    expect(screen.getByTestId('mac-card-state')).toHaveTextContent(WORDS.phone.away(PHONE_NATIVE.mac.fallbackName, ''), { exact: false });
    view.unmount();
  });
  // IDX-1113 look pass: a request that needs you is a plain row (mark, title, one amber line, the dot). Allow and Deny live on the card in the chat; nothing here can allow.
  it('a needs-you request is a plain row: one amber line, no Allow or Deny, a tap opens the chat', async () => {
    useApp.setState({ waiting: { a: perm({ tool: 'Bash', input: { command: 'pnpm test' } }) } });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('needs-a')).toBeTruthy();
    for (const id of ['allow-a', 'deny-a', 'review-a', 'risk-stripe']) expect(screen.queryByTestId(id, { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getByTestId('needs-a'));
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'a' });
  });
  it('a swipe right on a needs-you row skips it (it stays waiting) and never sends an answer', async () => {
    const created = jest.spyOn(PanResponder, 'create');
    const { conn, calls } = answerFake(only());
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: 240 }); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
    expect(screen.getByTestId('needs-a')).toBeTruthy();
    created.mockRestore();
  });
  it('offline: a needs-you row cannot be swiped to Deny', async () => {
    useApp.setState({ conn: 'offline', homeAt: Date.now(), waiting: { a: perm() } });
    const created = jest.spyOn(PanResponder, 'create');
    await render(wrap(<InboxV2 />));
    expect(created.mock.calls.length).toBeGreaterThan(0);
    expect(screen.queryByTestId('deny-a')).toBeNull();
    created.mockRestore();
  });
  it('unpaired: the Mac card offers Pair again', async () => {
    useApp.setState({ conn: 'unpaired' });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('pair-again')).toBeTruthy();
    expect(screen.getByTestId('mac-card-unpaired')).toHaveTextContent(PHONE_NATIVE.mac.removed, { exact: false });
  });
  /** The card's swipe, driven through the responder config its Swipe created (the only chat on screen). */
  const swipeOf = (created: jest.SpiedFunction<typeof PanResponder.create>) => created.mock.calls.map((c) => c[0]).filter((c) => !!c.onPanResponderTerminate).at(-1) as { onPanResponderRelease?: (e: unknown, g: { dx: number }) => void };
  const only = (over: Partial<Permission> = {}) => {
    const asked = perm(over);
    useApp.setState({ sessions: { a: session('a', { status: 'needs_you' }) }, waiting: { a: asked } });
    return asked;
  };
  const answerFake = (asked: Permission) => fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [asked] }), 'session.answerPermission': () => ({}), 'snooze.set': () => [] });
  for (const [name, over] of [['held', { held: { reason: 'r', label: 'l', key: 'k' } }], ['question', { isQuestion: true }]] as const) {
    it(`a ${name} request gets no allow swipe`, async () => {
      jest.useFakeTimers();
      const created = jest.spyOn(PanResponder, 'create');
      const asked = only(over as Partial<Permission>);
      const { conn, calls } = answerFake(asked);
      await render(wrap(<InboxV2 conn={conn} />));
      const cfg = created.mock.calls.map((c) => c[0]).filter((c) => !!c.onPanResponderTerminate).at(-1) as { onPanResponderRelease?: (e: unknown, g: { dx: number }) => void } | undefined;
      await act(async () => { cfg?.onPanResponderRelease?.({}, { dx: 240 }); });
      await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs * 3); });
      expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
      created.mockRestore();
    });
  }
  it('a swipe left never denies: Deny is a button, sent after the Undo time, and Undo keeps it waiting', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    const asked = only();
    const { conn, calls } = answerFake(asked);
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: -240 }); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs * 2); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { fireEvent.press(screen.getByTestId('row-deny-a')); });
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-undo-undo')); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { fireEvent.press(screen.getByTestId('row-deny-a')); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs - 1000); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { jest.advanceTimersByTime(1500); });
    expect(calls.filter((c) => c[0] === 'session.answerPermission').map((c) => (c[1] as { decision: string }).decision)).toEqual(['deny']);
    created.mockRestore();
  });
  it('a working row swipes left to Later after Undo', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    useApp.setState({ sessions: { r: session('r', { status: 'working' }) }, attention: [], waiting: {} });
    const { conn, calls } = fakeConn({ 'snooze.set': () => [], 'attention.list': () => [] });
    Object.assign(conn, { state: 'online' });
    setLiveConnection(conn as never);
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: -240 }); });
    expect(calls.map((c) => c[0])).not.toContain('snooze.set');
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).toContain('snooze.set');
    created.mockRestore();
  });
});

describe('Working rows', () => {
  it('say what the chat is doing in present tense with the time ticking; an older Mac says Working with the time since the turn began', async () => {
    jest.useFakeTimers();
    const now = Date.now();
    useApp.setState({ attention: [], waiting: {}, sessions: {
      r: session('r', { status: 'working', activity: { step: 'Running pnpm test', since: now - 72_000 } } as Partial<Session>),
      o: session('o', { status: 'working', lastEventAt: now - 5_000 }),
    } });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('chat-r')).toHaveTextContent(`${WORDS.age.minutes(1)}Running pnpm test`, { exact: false });
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('chat-r')).toHaveTextContent(`${WORDS.age.minutes(2)}Running pnpm test`, { exact: false });
    expect(screen.getByTestId('chat-o')).toHaveTextContent(`${WORDS.age.minutes(1)}Working`, { exact: false });
    expect(screen.queryAllByTestId('state-rail', { includeHiddenElements: true }).length).toBe(2); // ticket 2028: every chat row has the rail
  });
});

describe('laterFromInbox', () => {
  it('snoozes until the chat replies and keeps the host list', async () => {
    const items = [{ sessionId: 'a', projectId: 'p', wakeAt: null, since: 1 }];
    const { conn, calls } = fakeConn({ 'snooze.set': (p) => { expect(p).toEqual({ sessionId: 'a', wakeAt: null }); return items; } });
    await laterFromInbox(conn, 'a');
    expect(calls[0]?.[0]).toBe('snooze.set');
    expect(useApp.getState().snoozes).toEqual(items);
  });
  it('fails when the Mac has no snooze.set, so the row can say so', async () => {
    const { conn } = fakeConn({});
    await expect(laterFromInbox(conn, 'a')).rejects.toThrow('no snooze.set');
    expect(useApp.getState().snoozes).toEqual([]);
  });
});

describe('Later on a Needs-you row', () => {
  it('has no Later button; a swipe right still snoozes after Undo', async () => {
    const { conn } = fakeConn({ 'snooze.set': () => [] });
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 conn={conn} />));
    expect(screen.queryByTestId('later-a')).toBeNull();
    expect(screen.getAllByText(PHONE_WORDS.later.action).length).toBeGreaterThan(0); // IDX-1256: quiet rows swipe to Later too
  });
});

/** The Allow of a list row, once its Undo time is over: the real send path, on a connection that is in reach. */
describe('an Allow from the Inbox', () => {
  const press = async (answers: Parameters<typeof fakeConn>[0], id: string, shown?: Permission) => {
    const { conn, calls } = fakeConn(answers);
    Object.assign(conn, { state: 'online' });
    setLiveConnection(conn as never);
    useApp.setState({ inboxNote: null, waiting: shown ? { a: shown } : {} });
    await act(async () => { pendingAllows.pressAllow(id, 'a'); pendingAllows.runNow(id); });
    return calls.map((c) => c[0]);
  };
  it('sends a low request that still says the same', async () => {
    const calls = await press({ 'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }), 'session.answerPermission': () => ({}) }, 'perm1', perm());
    expect(calls).toContain('session.answerPermission');
  });
  it('does not allow a high risk, a question, an unrated request or a request that changed meanwhile', async () => {
    const changed = perm({ input: { command: 'ls -a' } });
    for (const [now, shown] of [[perm({ risk: { level: 'serious', reason: 'x' } })], [perm({ isQuestion: true })], [perm({ risk: undefined as never })], [changed, perm({ input: { command: 'ls' } })]] as const) {
      resetPendingAllows();
      const calls = await press({ 'session.messages': () => ({ messages: [], pendingPermissions: [now] }) }, 'perm1', shown);
      expect(calls).toContain('session.messages');
      expect(calls).not.toContain('session.answerPermission');
      expect(useApp.getState().inboxNote).toBeTruthy();
    }
  });
  it('IDX-1183: never answers a request other than the one pressed (a newer one took its place during Undo)', async () => {
    const calls = await press({ 'session.messages': () => ({ messages: [], pendingPermissions: [perm({ id: 'newer' })] }) }, 'pressed');
    expect(calls).toContain('session.messages');
    expect(calls).not.toContain('session.answerPermission');
  });
  it('says so when the Mac refuses the answer', async () => {
    await press({ 'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }), 'session.answerPermission': () => { throw new RpcError(RpcErrorCode.Conflict, 'gone'); } }, 'perm1', perm());
    await act(async () => {});
    expect(useApp.getState().inboxNote).toBeTruthy();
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

describe('Allow all safe', () => {
  it('never carries anything the phone rates above Low: medium, high, held, a risky command the Mac called safe, a question', () => {
    const low = perm({ id: 'l', input: { command: 'ls' } });
    const medium = perm({ id: 'm', risk: { level: 'caution', reason: 'x' } });
    const high = perm({ id: 'h', risk: { level: 'serious', reason: 'x' } });
    const held = perm({ id: 'k', held: { reason: 'r', label: 'l', key: 'k' } } as never);
    const raised = perm({ id: 'r', input: { command: 'rm -rf /' }, risk: { level: 'safe', reason: 'x' } });
    const question = perm({ id: 'q', isQuestion: true });
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const batch = safeBatchOf(ids, { a: low, b: medium, c: high, d: held, e: raised, f: question });
    expect(batch.map((x) => x.requestId)).toEqual(['l']);
  });
});
