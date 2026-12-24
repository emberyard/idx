import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Attention, ChatResult, Permission, Project, Session } from '@idx/protocol/schemas';
import { useOpenWaiting } from '../src/App';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { ResultsScreen } from '../src/screens/Results';
import { copyText } from '../src/screens/ChatParts';
import { ReplyPin } from '../src/chat/ReplyPin';
import { pendingAllows, resetArmedActions, resetPendingAllows, useArmedAction } from '../src/safeAllow';
import { unpairMac } from '../src/cache';
import { useApp } from '../src/store';

/** Ticket 1819: the native app's logic bugs (N2 to N9). Each test failed before the change. */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const now = Date.now();
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p1', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: now - 1000, ...over } as unknown as Session);
const project = (id: string): Project => ({ id, name: id, path: `/x/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false } as unknown as Project);
const wait = (sessionId: string): Attention => ({ sessionId, projectId: 'p1', kind: 'permission', since: 1 } as unknown as Attention);

const base = () => ({ conn: 'online' as const, hosts: [], homeLoaded: true, v2: true, route: { name: 'inbox' } as never, cards: {}, profiles: [], inboxQuery: '', inboxNote: null, waiting: {},
  projects: [project('p1')], attention: [] as Attention[], snoozes: [], sessions: { a: session('a', { status: 'needs_you' }), b: session('b', { status: 'needs_you' }) } });
beforeEach(() => { useApp.setState(base()); resetPendingAllows(); resetArmedActions(); });
afterEach(async () => { await cleanup(); jest.useRealTimers(); jest.restoreAllMocks(); resetPendingAllows(); resetArmedActions(); });

describe('N2: a waiting request opens its chat on launch and on return to the front, not on every change', () => {
  const Probe = () => { useOpenWaiting(); return <Text>probe</Text>; };
  it('a request that arrives later does not pull the person out of the Inbox', async () => {
    useApp.setState({ homeLoaded: false, attention: [] });
    await render(<Probe />);
    await act(async () => { useApp.setState({ homeLoaded: true, attention: [wait('a')] }); });
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'a' }); // launch: the one waiting chat opens
    await act(async () => { useApp.setState({ route: { name: 'inbox' } as never, attention: [wait('b')] }); });
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
  });
  it('coming back to the front still opens the one waiting chat', async () => {
    let handler: ((s: string) => void) | null = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_e: string, fn: (s: string) => void) => { handler = fn; return { remove: () => undefined }; }) as never);
    useApp.setState({ homeLoaded: true, attention: [] });
    await render(<Probe />);
    await act(async () => { useApp.setState({ attention: [wait('b')] }); });
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
    await act(async () => { handler?.('active'); });
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'b' });
  });
});

describe('N3: an armed action is not cancelled by the next one or by leaving the screen', () => {
  const MS = 120;
  const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
  it('arming a second action runs the first at once; the second still runs on time', async () => {
    const ran: string[] = [];
    let hook: ReturnType<typeof useArmedAction> | null = null;
    const C = () => { hook = useArmedAction(MS); return null; };
    await render(<C />);
    await act(async () => { hook!.arm('first', () => ran.push('A')); });
    await act(async () => { hook!.arm('second', () => ran.push('B')); });
    expect(ran).toEqual(['A']);
    await act(async () => { await sleep(MS + 80); });
    expect(ran).toEqual(['A', 'B']);
  });
  it('leaving the screen does not cancel it; Undo does', async () => {
    const ran: string[] = [];
    let hook: ReturnType<typeof useArmedAction> | null = null;
    const C = () => { hook = useArmedAction(MS); return null; };
    const r = await render(<C />);
    await act(async () => { hook!.arm('later', () => ran.push('A')); });
    await act(async () => { r.unmount(); });
    await act(async () => { await sleep(MS + 80); });
    expect(ran).toEqual(['A']);
    await render(<C />);
    await act(async () => { hook!.arm('later', () => ran.push('B')); hook!.cancel(); });
    await act(async () => { await sleep(MS + 80); });
    expect(ran).toEqual(['A']);
  });
});

describe('N4: an armed Allow that fails says so', () => {
  it('shows a plain error in the Inbox instead of nothing', async () => {
    const conn = { call: jest.fn(async () => ({ messages: [], pendingPermissions: [] })) } as unknown as Connection;
    useApp.setState({ ...base(), attention: [wait('a')] });
    await render(wrap(<InboxV2 conn={conn} />));
    await act(async () => { pendingAllows.pressAllow('r1', 'a'); });
    await act(async () => { pendingAllows.runNow('r1'); });
    await waitFor(() => expect(screen.getByTestId('inbox-note')).toHaveTextContent(PHONE_V2.copy.approveFailed));
  });
});

describe('N5: Copy copies', () => {
  it('puts the text on the clipboard and resolves only then; a failed copy rejects (so "Copied" is never shown)', async () => {
    const clip = (globalThis as unknown as { __clipboard: { text: string | null; fail: boolean } }).__clipboard;
    await copyText('hello');
    expect(clip.text).toBe('hello');
    clip.fail = true;
    await expect(copyText('again')).rejects.toThrow();
    expect(clip.text).toBe('hello');
    clip.fail = false;
  });
});

describe('N7: Forget this Mac also asks the Mac to remove this phone', () => {
  const origin = 'https://forget.example.ts.net';
  const ready = (features: string[]) => useApp.setState({ conn: 'online', compat: { features: new Set(features) } as never });
  it('calls phone.forgetSelf first, then clears the phone', async () => {
    ready(['phone.forgetSelf']);
    const order: string[] = [];
    const conn = { call: jest.fn(async (m: string) => { order.push(m); return { ok: true }; }) } as unknown as Connection;
    await unpairMac(origin, conn);
    expect(order).toEqual(['phone.forgetSelf']);
    expect(useApp.getState().conn).toBe('unpaired');
  });
  it('still forgets the phone when the Mac does not answer, and skips the call on a Mac that does not have it', async () => {
    ready(['phone.forgetSelf']);
    const failing = { call: jest.fn(async () => { throw new Error('offline'); }) } as unknown as Connection;
    await unpairMac(origin, failing);
    expect(useApp.getState().conn).toBe('unpaired');
    ready([]);
    const old = { call: jest.fn(async () => ({ ok: true })) } as unknown as Connection;
    await unpairMac(origin, old);
    expect(old.call).not.toHaveBeenCalled();
  });
});

describe('N8: Results make one call and say when it failed', () => {
  const result = (id: string): ChatResult => ({ sessionId: id, projectId: 'p1', replyId: `m-${id}`, summaryId: null, spokenSummary: `Summary ${id}.`, finishedAt: now, outcome: 'done', files: { count: 0, add: 0, del: 0, list: [], diff: false }, workedMs: null, steps: null } as ChatResult);
  it('reads session.results once, never one session.messages per chat', async () => {
    useApp.setState({ ...base(), sessions: { a: session('a'), b: session('b'), c: session('c') } });
    const calls: string[] = [];
    const conn = { call: jest.fn(async (m: string) => { calls.push(m); return m === 'session.results' ? [result('a'), result('b'), result('c')] : { messages: [] }; }) } as unknown as Connection;
    await render(wrap(<ResultsScreen conn={conn} />));
    await waitFor(() => expect(screen.getByTestId('result-a')).toBeTruthy());
    expect(calls).toEqual(['session.results']);
    expect(screen.getByTestId('result-c')).toBeTruthy();
  });
  it('a failed read is an error, not "No finished answers yet"', async () => {
    useApp.setState({ ...base(), sessions: { a: session('a') } });
    const conn = { call: jest.fn(async () => { throw new Error('down'); }) } as unknown as Connection;
    await render(wrap(<ResultsScreen conn={conn} />));
    expect(await screen.findByTestId('results-error')).toHaveTextContent(PHONE_REMOTE.native.copy.resultsFailed.replace(/\.$/, ''), { exact: false });
    expect(screen.queryByTestId('results-empty')).toBeNull();
  });
});

describe('N9: the reply pin does not offer one-tap Allow for a command it does not fully show', () => {
  const tool = (command: string): Permission => ({ id: 't1', tool: 'Bash', input: { command }, description: command, title: 'Run?', risk: { level: 'caution', reason: 'Runs.' } } as unknown as Permission);
  const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
  it('a one-line command keeps one-tap Allow', async () => {
    await render(<ReplyPin p={tool('pnpm -r test')} sessionId="s" conn={conn} onReview={() => undefined} />);
    expect(screen.getByTestId('reply-pin-allow')).toBeTruthy();
    expect(screen.queryByTestId('reply-pin-more')).toBeNull();
  });
  it('a multi-line command says how many lines are hidden and sends the person to Review', async () => {
    await render(<ReplyPin p={tool('echo one\nrm -rf build\necho three')} sessionId="s" conn={conn} onReview={() => undefined} />);
    expect(screen.queryByTestId('reply-pin-allow')).toBeNull();
    expect(screen.getByTestId('reply-pin-review')).toBeTruthy();
    expect(screen.getByTestId('reply-pin-more')).toHaveTextContent(PHONE_WEB.copy.composer.pinMoreLines(2));
    await fireEvent.press(screen.getByTestId('reply-pin-review'));
    expect(conn.call).not.toHaveBeenCalled();
  });
});
