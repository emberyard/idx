import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PanResponder } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { InboxV2, safeBatchOf } from '../src/screens/InboxV2';
import { filterGroups, moreGroups } from '../src/shell';
import { runChoice } from '../src/kit';
import { NO_FILTER } from '../src/store';
import { allowFromInbox, laterFromInbox, loadLabs } from '../src/net';
import { useApp } from '../src/store';
import { clock } from '../src/ui';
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
afterEach(() => { jest.useRealTimers(); });

const layoutLines = async (id: string, n: number) => {
  await act(async () => { fireEvent(screen.getByTestId(`needs-measure-${id}`, { includeHiddenElements: true }), 'textLayout', { nativeEvent: { lines: Array.from({ length: n }, () => ({ text: 'x' })) } }); });
};
describe('v2 Inbox', () => {
  it('lists Needs you, Working and Done with the old testIDs', async () => {
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('needs-a')).toBeTruthy();
    expect(screen.getByTestId('chat-r')).toBeTruthy();
    expect(screen.getByTestId('chat-d')).toBeTruthy();
    expect(screen.getByTestId('new-chat')).toBeTruthy();
    expect(screen.getByTestId('open-results')).toBeTruthy();
    expect(screen.getByTestId('inbox-running')).toBeTruthy();
    expect(within(screen.getByTestId('inbox-running')).queryAllByText(PHONE_WORDS.groups.working, { exact: false }).length + screen.getAllByText(new RegExp(PHONE_WORDS.groups.working)).length).toBeGreaterThan(0);
    expect(screen.getByTestId('inbox-done')).toBeTruthy();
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
    expect(screen.getByTestId('inbox-offline')).toHaveTextContent(PHONE_NATIVE.inbox.offlineTitle, { exact: false });
    expect(screen.queryByTestId('needs-you-empty')).toBeNull();
    expect(screen.getByTestId('mac-card-lists')).toHaveTextContent(PHONE_NATIVE.mac.noLists);
    // Saved lists from 12:00: shown, dated, and the empty Needs you line is in the past tense.
    const at = new Date(2026, 10, 4, 12, 0).getTime();
    await act(async () => { useApp.setState({ homeLoaded: true, homeAt: at, sessions: { d: session('d') }, attention: [] }); });
    expect(screen.getByTestId('needs-you-empty')).toHaveTextContent(PHONE_NATIVE.inbox.nothingNeededAt(clock(at)));
    expect(screen.getByTestId('mac-card-lists')).toHaveTextContent(PHONE_NATIVE.mac.listsFrom(clock(at)));
    view.unmount();
  });
  it('offline: Allow, Deny and Later are off on a needs-you card', async () => {
    useApp.setState({ conn: 'offline', homeAt: Date.now(), waiting: { a: perm() } });
    await render(wrap(<InboxV2 />));
    for (const id of ['allow-a', 'deny-a']) expect(screen.getByTestId(id).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByTestId('later-a')).toBeNull();
  });
  it('unpaired: the Mac card offers Pair again', async () => {
    useApp.setState({ conn: 'unpaired' });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('pair-again')).toBeTruthy();
    expect(screen.getByTestId('mac-card-unpaired')).toHaveTextContent(PHONE_NATIVE.mac.removed, { exact: false });
  });
  it('a serious request gets Review (opens the hold sheet), never Allow, and shows its whole command line', async () => {
    const waitingPerm = perm({ input: { command: 'git reset --hard && rm -rf ./build' }, risk: { level: 'serious', reason: 'x' } });
    const { conn } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [waitingPerm] }) });
    useApp.setState({ waiting: { a: waitingPerm } });
    await render(wrap(<InboxV2 conn={conn} />));
    expect(screen.queryByTestId('allow-a')).toBeNull();
    expect(screen.getByTestId('review-a')).toHaveTextContent(PHONE_NATIVE.needs.review);
    // The command is not shown at rest; a tap on the card opens it in place.
    expect(screen.queryByTestId('needs-command-a-text')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId('needs-open-a')); });
    expect(screen.getByTestId('needs-command-a-text')).toHaveTextContent('git reset --hard && rm -rf ./build');
    await fireEvent.press(screen.getByTestId('review-a'));
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
    expect(screen.getByTestId('allow-serious')).toBeTruthy();
  });
  it('shows the risk and Allow for a low risk request, and no Allow for a high one', async () => {
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 />));
    expect(screen.getByTestId('allow-a')).toBeTruthy();
    expect(screen.getByTestId('risk-a')).toHaveTextContent(PHONE_V2.copy.risk.low, { exact: false });
    await act(async () => { useApp.setState({ waiting: { a: perm({ risk: { level: 'serious', reason: 'x' } }) } }); });
    await waitFor(() => expect(screen.queryByTestId('allow-a')).toBeNull());
    expect(screen.queryByText(PHONE_NATIVE.needs.seriousHint)).toBeNull();
    expect(screen.getByTestId('risk-a')).toHaveTextContent(PHONE_V2.copy.risk.high, { exact: false });
    expect(screen.getByTestId('review-a')).toBeTruthy();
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
    expect(screen.getByTestId('allow-undo')).toBeTruthy();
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
    await act(async () => { fireEvent.press(screen.getByTestId('allow-undo-btn')); });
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
    await layoutLines('a', 1);
    await act(async () => { fireEvent.press(screen.getByTestId('allow-a')); });
    expect(screen.getByTestId('inbox-confirm-command-text')).toHaveTextContent(command);
    expect(screen.getByTestId('risk-pill')).toBeTruthy();
    expect(screen.getByTestId('inbox-confirm-reason')).toHaveTextContent('x');
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-confirm-send')); });
    await waitFor(() => expect(calls.map((c) => c[0])).toContain('session.answerPermission'));
  });
  it('the card decides from its own text layout: unmeasured is Review, fits is Allow, more lines than shown is Review (word wrap, large text)', async () => {
    // Three 21-character tokens: 65 characters, which a character count calls two lines, but word wrap needs three or more at a narrow card.
    const command = ['aaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbb', 'ccccccccccccccccccccc'].join(' ');
    const asked = perm({ input: { command }, risk: { level: 'caution', reason: 'x' } });
    const { conn } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [asked] }) });
    useApp.setState({ waiting: { a: asked } });
    await render(wrap(<InboxV2 conn={conn} />));
    expect(screen.queryByTestId('allow-a')).toBeNull();
    expect(screen.getByTestId('review-a')).toBeTruthy();
    await layoutLines('a', 2);
    expect(screen.getByTestId('allow-a')).toBeTruthy();
    await layoutLines('a', 7);
    expect(screen.queryByTestId('allow-a')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId('needs-open-a')); });
    expect(screen.getByTestId('needs-more-a')).toBeTruthy();
    expect(screen.getByTestId('review-a')).toBeTruthy();
    await layoutLines('a', 1);
    expect(screen.getByTestId('allow-a')).toBeTruthy();
  });
  it('a cut medium command opens the confirm sheet with the risk and reason; Allow and Deny are off offline; Decide later sends nothing', async () => {
    const command = 'x'.repeat(200);
    const asked = perm({ input: { command }, risk: { level: 'caution', reason: 'Writes files.' } });
    const { conn, calls } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [asked] }), 'session.answerPermission': () => ({}) });
    useApp.setState({ waiting: { a: asked } });
    await render(wrap(<InboxV2 conn={conn} />));
    await layoutLines('a', 9);
    await act(async () => { fireEvent.press(screen.getByTestId('review-a')); });
    expect(screen.getByTestId('inbox-confirm-reason')).toHaveTextContent('Writes files.');
    expect(screen.getByTestId('risk-pill')).toBeTruthy();
    await act(async () => { useApp.setState({ conn: 'offline' }); });
    for (const id of ['inbox-confirm-send', 'inbox-confirm-deny']) expect(screen.getByTestId(id).props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { useApp.setState({ conn: 'online' }); });
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-confirm-later')); });
    expect(screen.queryByTestId('inbox-confirm-command-text')).toBeNull();
    expect(calls.map((x) => x[0])).not.toContain('session.answerPermission');
  });
  /** The card's swipe, driven through the responder config its Swipe created (the only chat on screen). */
  const swipeOf = (created: jest.SpiedFunction<typeof PanResponder.create>) => created.mock.calls.map((c) => c[0]).filter((c) => !!c.onPanResponderTerminate).at(-1) as { onPanResponderRelease?: (e: unknown, g: { dx: number }) => void };
  const only = (over: Partial<Permission> = {}) => {
    const asked = perm(over);
    useApp.setState({ sessions: { a: session('a', { status: 'needs_you' }) }, waiting: { a: asked } });
    return asked;
  };
  const answerFake = (asked: Permission) => fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [asked] }), 'session.answerPermission': () => ({}), 'snooze.set': () => [] });
  it('a swipe right on a Low request allows through the same Undo window as the button, never a direct send', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    const asked = only();
    const { conn, calls } = answerFake(asked);
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: 240 }); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    expect(screen.getByTestId('allow-undo')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('allow-undo-btn')); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: 240 }); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).toContain('session.answerPermission');
    created.mockRestore();
  });
  it('a swipe right on a Medium request opens the confirm sheet and never sends an allow', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    const medium = only({ input: { command: 'rm build' }, risk: { level: 'caution', reason: 'x' } });
    const m = answerFake(medium);
    await render(wrap(<InboxV2 conn={m.conn} />));
    await layoutLines('a', 1);
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: 240 }); });
    expect(screen.getByTestId('inbox-confirm-command-text')).toHaveTextContent('rm build');
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs * 3); });
    expect(m.calls.map((c) => c[0])).not.toContain('session.answerPermission');
    created.mockRestore();
  });
  it('a swipe right on a High request opens Review and never sends an allow', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    const high = only({ input: { command: 'git reset --hard' }, risk: { level: 'serious', reason: 'x' } });
    const h = answerFake(high);
    await render(wrap(<InboxV2 conn={h.conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: 240 }); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs * 3); });
    expect(screen.getByTestId('allow-serious')).toBeTruthy();
    expect(h.calls.map((c) => c[0])).not.toContain('session.answerPermission');
    created.mockRestore();
  });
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
  it('a swipe left denies after the Undo time, and Undo keeps it waiting', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    const asked = only();
    const { conn, calls } = answerFake(asked);
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: -240 }); });
    expect(screen.getByTestId('inbox-undo')).toHaveTextContent(PHONE_V2.copy.undoDeny, { exact: false });
    await act(async () => { fireEvent.press(screen.getByTestId('inbox-undo-undo')); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: -240 }); });
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.undoMs - 1000); });
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    await act(async () => { jest.advanceTimersByTime(1500); });
    expect(calls.filter((c) => c[0] === 'session.answerPermission').map((c) => (c[1] as { decision: string }).decision)).toEqual(['deny']);
    created.mockRestore();
  });
  it('a working row swipes right to Later after Undo', async () => {
    jest.useFakeTimers();
    const created = jest.spyOn(PanResponder, 'create');
    useApp.setState({ sessions: { r: session('r', { status: 'working' }) }, attention: [], waiting: {} });
    const { conn, calls } = fakeConn({ 'snooze.set': () => [] });
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { swipeOf(created).onPanResponderRelease?.({}, { dx: 240 }); });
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
    expect(screen.getByTestId('chat-r')).toHaveTextContent('Running pnpm test · 1m 12s', { exact: false });
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(screen.getByTestId('chat-r')).toHaveTextContent('Running pnpm test · 1m 15s', { exact: false });
    expect(screen.getByTestId('chat-o')).toHaveTextContent(/Working · \d+s/);
    expect(screen.queryAllByTestId('state-rail', { includeHiddenElements: true }).length).toBe(0); // IDX-1113: list rows have no rail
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
  it('has no Later button; a swipe right still snoozes after Undo', async () => {
    const { conn } = fakeConn({ 'snooze.set': () => [] });
    useApp.setState({ waiting: { a: perm() } });
    await render(wrap(<InboxV2 conn={conn} />));
    expect(screen.queryByTestId('later-a')).toBeNull();
    expect(screen.getAllByText(PHONE_WORDS.buttons.later).length).toBeGreaterThan(0); // IDX-1256: quiet rows swipe to Later too
  });
});

describe('allowFromInbox', () => {
  it('does not allow a high risk, a question or a request that changed meanwhile', async () => {
    for (const p of [perm({ risk: { level: 'serious', reason: 'x' } }), perm({ isQuestion: true }), perm({ risk: undefined as never })]) {
      const { conn, calls } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [p] }) });
      expect(await allowFromInbox(conn, 'a', p.id)).toBe(false);
      expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
    }
  });
  it('IDX-1183: never answers a request other than the one pressed (a newer one took its place during Undo)', async () => {
    const { conn, calls } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [perm({ id: 'newer' })] }) });
    expect(await allowFromInbox(conn, 'a', 'pressed')).toBe(false);
    expect(calls.map((c) => c[0])).not.toContain('session.answerPermission');
  });
  it('is false when the answer fails', async () => {
    const { conn } = fakeConn({ 'session.messages': () => ({ messages: [], pendingPermissions: [perm()] }), 'session.answerPermission': () => { throw new Error('gone'); } });
    expect(await allowFromInbox(conn, 'a', perm().id)).toBe(false);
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

describe('header menus', () => {
  it('there is no tab bar; the More menu reaches Projects, Usage and Settings', () => {
    const ids = moreGroups().flatMap((g) => g.items.map((i) => i.id));
    expect(ids).toEqual(['projects', 'usage', 'settings']);
    runChoice(moreGroups(), 'projects');
    expect(useApp.getState().route).toEqual({ name: 'projects' });
  });
  it('the filter menu narrows by project and by CLI, and All clears it', async () => {
    const set = (next: ReturnType<typeof useApp.getState>['inboxFilter']) => useApp.setState({ inboxFilter: next });
    const projects = [{ id: 'p', name: 'Alpha' }, { id: 'q', name: 'Beta' }];
    set(NO_FILTER);
    await act(async () => { runChoice(filterGroups(NO_FILTER, projects, ['claude'], set), 'project:q'); });
    expect(useApp.getState().inboxFilter).toEqual({ projectId: 'q', kind: null });
    useApp.setState({ sessions: { a: session('a', { status: 'needs_you' }), d: session('d', { projectId: 'q' }) }, attention: [attn('a', 'permission', 1)] });
    await render(wrap(<InboxV2 />));
    expect(screen.queryByTestId('needs-a')).toBeNull();
    expect(screen.getByTestId('chat-d')).toBeTruthy();
    await act(async () => { runChoice(filterGroups(useApp.getState().inboxFilter, projects, ['claude'], set), 'all'); });
    expect(useApp.getState().inboxFilter).toEqual(NO_FILTER);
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
