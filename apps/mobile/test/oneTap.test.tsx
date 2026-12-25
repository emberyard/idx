import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { APPROVAL_TEST_IDS, forgetBypassConfirms, type Connection } from '@idx/phone-core';
import { PHONE_CHAT_LAB_ID } from '@idx/protocol/config';
import type { Attention, Message, Permission, Session } from '@idx/protocol/schemas';
import { Approval } from '../src/chat/Approval';
import { BypassConfirmBody } from '../src/chat/BypassConfirm';
import { ChatV2 } from '../src/screens/ChatV2';
import { WorkScreen as InboxV2, rowAllow } from '../src/screens/Work';
import { NewChatScreen } from '../src/screens/NewChat';
import { resetPendingAllows, dropHeldAnswers } from '../src/safeAllow';
import { useApp } from '../src/store';

// IDX-1343: the phone asks no more than the Mac. One tap where the Mac takes one step; a sheet only where the command is cut off.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const LONG = Array.from({ length: 12 }, (_, i) => `echo step-${i} && pnpm --filter pkg-${i} run build`).join('\n');
const perm = (level: 'safe' | 'caution' | 'serious' | null, over: Partial<Permission> = {}): Permission =>
  ({ id: 'p1', tool: 'Bash', input: { command: 'pnpm -r test' }, title: 'Run the test suite?', ...(level ? { risk: { level, reason: 'Reads files and runs tests.' } } : {}), ...over } as unknown as Permission);
const NO_FACTS = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
const session = (over: Partial<Session> = {}): Session =>
  ({ id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask', ...over } as unknown as Session);

/** The request on the card, as the Mac still has it (asked before an answer goes, IDX-1920). */
const onCard: Permission[] = [];
function fake(pending: Permission[] = onCard) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const conn = {
    call: jest.fn(async (m: string, p: Record<string, unknown>) => {
      calls.push([m, p]);
      if (m === 'session.messages') return { messages: [], pendingPermissions: pending };
      if (m === 'session.setMode') return session({ permissionMode: p.mode as Session['permissionMode'] });
      if (m === 'session.create' || m === 'session.quickStart') return m === 'session.create' ? session({ id: 'n' }) : { session: session({ id: 'n' }) };
      if (m === 'safety.get') return useApp.getState().safety;
      if (m === 'account.models') return { models: [] };
      return {};
    }),
    resume: async () => undefined,
  } as unknown as Connection;
  return { conn, calls };
}
const answers = (calls: Array<[string, Record<string, unknown>]>) => calls.filter(([k]) => k === 'session.answerPermission').map(([, p]) => p.decision);
const card = async (p: Permission, conn: Connection) => (onCard.splice(0, onCard.length, p), render(<SafeAreaProvider initialMetrics={frame}><Approval p={p} sessionId="s" conn={conn} /></SafeAreaProvider>));

afterEach(async () => { dropHeldAnswers(); resetPendingAllows(); forgetBypassConfirms(); await cleanup(); jest.useRealTimers(); useApp.setState({ conn: 'online' }); });

describe('approval tiers (item 1)', () => {
  it('low: Allow waits on the 5 s Undo, nothing sent at once', async () => {
    const { conn, calls } = fake();
    useApp.setState({ conn: 'online' });
    await card(perm('safe'), conn);
    await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.allow));
    expect(screen.getByTestId(APPROVAL_TEST_IDS.undo)).toBeTruthy();
    expect(answers(calls)).toEqual([]);
  });

  it('medium with the whole command on the card: one tap sends Allow, no sheet', async () => {
    const { conn, calls } = fake();
    useApp.setState({ conn: 'online' });
    await card(perm('caution'), conn);
    await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.allow)); });
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.confirm)).toBeNull();
    expect(answers(calls)).toEqual(['allow']);
  });

  it('medium (and unrated) with the command cut off: the sheet with the whole command, then one tap', async () => {
    for (const level of ['caution', null] as const) {
      const { conn, calls } = fake();
      useApp.setState({ conn: 'online' });
      await card(perm(level, { input: { command: LONG } }), conn);
      await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.allow));
      expect(screen.getByTestId(APPROVAL_TEST_IDS.confirm)).toBeTruthy();
      expect(answers(calls)).toEqual([]);
      await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.hold)); });
      expect(answers(calls)).toEqual(['allow']);
      await cleanup();
    }
  });

  it('high: Review opens the sheet; one tap on Allow there sends it (no hold)', async () => {
    const { conn, calls } = fake();
    useApp.setState({ conn: 'online' });
    await card(perm('serious'), conn);
    await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.allow));
    expect(screen.getByTestId('allow-serious')).toBeTruthy();
    expect(answers(calls)).toEqual([]);
    const allow = screen.getByTestId(APPROVAL_TEST_IDS.hold);
    expect(allow.props.accessibilityHint).toBeUndefined();
    await act(async () => { await fireEvent.press(allow); });
    expect(answers(calls)).toEqual(['allow']);
  });

  it('Deny is one tap on every tier', async () => {
    for (const level of ['safe', 'caution', 'serious'] as const) {
      const { conn, calls } = fake();
      useApp.setState({ conn: 'online' });
      await card(perm(level), conn);
      await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.deny)); });
      expect(answers(calls)).toEqual(['deny']);
      await cleanup();
    }
  });
});

describe('Always allow (item 4)', () => {
  it('a visible button next to Allow sends Always allow in one tap; no alert, no sheet', async () => {
    const { conn, calls } = fake();
    useApp.setState({ conn: 'online' });
    await card(perm('caution', { allowAlways: true }), conn);
    const always = screen.getByTestId(APPROVAL_TEST_IDS.always);
    expect(always).toHaveTextContent('For this chat: allow this exact command');
    // The label already says for how long, so it is not said twice (ticket 2024).
    expect(screen.queryByTestId('always-hint')).toBeNull();
    await act(async () => { await fireEvent.press(always); });
    expect(answers(calls)).toEqual(['always']);
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.confirm)).toBeNull();
  });

  it('is a full 44 pt target set apart below Deny and Allow (gap measured on the simulator: 20 pt)', async () => {
    const { conn } = fake();
    useApp.setState({ conn: 'online' });
    await card(perm('caution', { allowAlways: true }), conn);
    const always = screen.getByTestId(APPROVAL_TEST_IDS.always);
    expect(StyleSheet.flatten(always.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(StyleSheet.flatten(always.parent!.parent!.props.style ?? {}).marginTop ?? StyleSheet.flatten(always.parent!.props.style ?? {}).marginTop).toBeGreaterThanOrEqual(8);
  });

  it('is not offered where the Mac does not offer it, nor for high', async () => {
    const { conn } = fake();
    useApp.setState({ conn: 'online' });
    await card(perm('caution'), conn);
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.always)).toBeNull();
    await cleanup();
    await card(perm('serious', { allowAlways: true }), conn);
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.always)).toBeNull();
  });
});

describe('Run without asking, once per project (item 2)', () => {
  const chat = async (conn: Connection, facts = NO_FACTS) => {
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session() }, projects: [], attention: [], labs: [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }] as never,
      chats: { s: { messages: [] as Message[], pending: [], streaming: {}, loaded: true } }, safety: facts });
    return render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={conn} /></SafeAreaProvider>);
  };
  /** Ticket 2000: the choices are one step in, behind the Mode row. */
  const modes = async () => { const row = screen.queryByTestId('sheet-mode'); if (row) await fireEvent.press(row); };
  const setModes = (calls: Array<[string, Record<string, unknown>]>) => calls.filter(([k]) => k === 'session.setMode').map(([, p]) => p);

  it('the confirm is a plain one-tap sheet (no Face ID, no typed word)', async () => {
    const done = jest.fn();
    await render(<BypassConfirmBody onCancel={() => undefined} onConfirmed={done} />);
    expect(screen.queryByTestId('bypass-typed')).toBeNull();
    await fireEvent.press(screen.getByTestId('bypass-ok'));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('asks once in a project, then switching is one tap with no prompt; every call carries confirmBypass', async () => {
    const { conn, calls } = fake();
    await chat(conn);
    await fireEvent.press(screen.getByTestId('chat-title'));
    await modes();
    await fireEvent.press(screen.getByTestId('mode-bypass'));
    expect(screen.getByTestId('bypass-confirm')).toBeTruthy();
    await act(async () => { await fireEvent.press(screen.getByTestId('bypass-ok')); });
    await modes();
    await act(async () => { await fireEvent.press(screen.getByTestId('mode-ask')); });
    await modes();
    await act(async () => { await fireEvent.press(screen.getByTestId('mode-bypass')); });
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    expect(setModes(calls)).toEqual([{ id: 's', mode: 'bypass', confirmBypass: true }, { id: 's', mode: 'ask' }, { id: 's', mode: 'bypass', confirmBypass: true }]);
  });

  it('a project the Mac already confirmed never asks, and still sends the flag a released Mac checks', async () => {
    const { conn, calls } = fake();
    await chat(conn, { ...NO_FACTS, bypassConfirmed: { p: true } });
    await fireEvent.press(screen.getByTestId('chat-title'));
    await modes();
    await act(async () => { await fireEvent.press(screen.getByTestId('mode-bypass')); });
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    expect(setModes(calls)).toEqual([{ id: 's', mode: 'bypass', confirmBypass: true }]);
  });

  it('New chat: no prompt in a confirmed project; session.create carries confirmBypass', async () => {
    const { conn, calls } = fake();
    useApp.setState({ conn: 'online', hosts: [], sessions: {}, attention: [], projects: [{ id: 'p', name: 'App', path: '/x', lastOpenedAt: 1, archived: false } as never],
      profiles: [{ id: 'me', provider: 'claude', kind: 'claude' }] as never, safety: { ...NO_FACTS, bypassConfirmed: { p: true } }, compat: null as never });
    await render(<SafeAreaProvider initialMetrics={frame}><NewChatScreen conn={conn} projectId="p" autoFocus={false} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('mode-word'));
    await act(async () => { await fireEvent.press(screen.getByTestId('mode-bypass')); });
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'go'); });
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    const create = calls.find(([k]) => k === 'session.create')?.[1];
    expect(create).toMatchObject({ projectId: 'p', permissionMode: 'bypass', confirmBypass: true });
  });
});

describe('Inbox: answer from the waiting row (item 5)', () => {
  const inbox = async (p: Permission, conn: Connection) => {
    useApp.setState({ conn: 'online', hosts: [], sessions: { b: session({ id: 'b', status: 'needs_you' }) }, attention: [{ sessionId: 'b', projectId: 'p', kind: 'permission', since: 1 } as unknown as Attention],
      snoozes: [], projects: [], homeLoaded: true, waiting: { b: p } });
    const view = await render(<SafeAreaProvider initialMetrics={frame}><InboxV2 conn={conn} /></SafeAreaProvider>);
    // The row measured its command: one line at this width (a longer one is read whole first).
    const measure = screen.queryByTestId('row-measure-b', { includeHiddenElements: true }); // absent once this command was measured
    if (measure) await act(async () => { fireEvent(measure, 'textLayout', { nativeEvent: { lines: [{}] } }); });
    return view;
  };
  const pm = (level: 'safe' | 'caution' | 'serious', over: Partial<Permission> = {}) => perm(level, { id: 'r1', ...over });

  it('the rule: low = Undo, medium = one tap, high = Review, cut or unmeasured = Review with the whole command', () => {
    expect(rowAllow(pm('safe'), 1)).toBe('undo');
    expect(rowAllow(pm('caution'), 1)).toBe('send');
    expect(rowAllow(pm('serious'), 1)).toBe('review');
    expect(rowAllow(pm('caution', { held: { reason: 'x' } } as never), 1)).toBe('review');
    expect(rowAllow(pm('caution'), 9)).toBe('review');
    expect(rowAllow(pm('safe'), null)).toBe('review');
    expect(rowAllow(pm('safe', { isQuestion: true } as never), 1)).toBeNull();
  });

  it('medium: Allow on the row asks a second time, with the whole command, before anything is sent', async () => {
    const p = pm('caution');
    const { conn, calls } = fake([p]);
    await inbox(p, conn);
    expect(screen.getByTestId('row-command-b').props.accessibilityLabel).toBe('pnpm -r test');
    await act(async () => { await fireEvent.press(screen.getByTestId('row-allow-b')); });
    expect(answers(calls)).toEqual([]);
    expect(screen.getByTestId('inbox-confirm-command').props.accessibilityLabel).toBe('pnpm -r test');
    await act(async () => { await fireEvent.press(screen.getByTestId('inbox-confirm-allow')); });
    expect(answers(calls)).toEqual(['allow']);
  });

  it('low: Allow on the row waits on the Undo', async () => {
    const p = pm('safe');
    const { conn, calls } = fake([p]);
    await inbox(p, conn);
    await act(async () => { await fireEvent.press(screen.getByTestId('row-allow-b')); });
    expect(screen.getByTestId(APPROVAL_TEST_IDS.undo)).toBeTruthy();
    expect(answers(calls)).toEqual([]);
  });

  it('high: the row offers no Allow, only Review, and nothing is sent from the list', async () => {
    const p = pm('serious');
    const { conn, calls } = fake([p]);
    await inbox(p, conn);
    expect(screen.queryByTestId('row-allow-b')).toBeNull();
    expect(screen.getByTestId('row-open-b')).toHaveTextContent('Review');
    await act(async () => { await fireEvent.press(screen.getByTestId('row-open-b')); });
    expect(answers(calls)).toEqual([]);
  });
});
