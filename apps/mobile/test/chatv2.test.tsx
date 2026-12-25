import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { ActionSheetIOS, Alert, Keyboard, Share, StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_LAB_ID, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Message, Permission, Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { dropMac, forgetSent, liveMac, macBack } from './liveMac';
import { phoneOutbox } from './queue';
import { useApp } from '../src/store';
import { MOTION, PALETTES } from '../src/theme';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (over: Partial<Session> = {}): Session =>
  ({ id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask', ...over } as unknown as Session);
const m = (id: string, role: Message['role'], parts: Message['parts']): Message => ({ id, sessionId: 's', role, parts, ts: 1 } as Message);
const perm = (id: string, level?: 'safe' | 'caution' | 'serious', over: Partial<Permission> = {}): Permission =>
  ({ id, tool: 'Bash', input: { command: 'pnpm -r test' }, title: 'Run the test suite?', ...(level ? { risk: { level, reason: 'Reads files and runs tests.' } } : {}), ...over } as unknown as Permission);

function fakeConn() {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (method: string, params: unknown) => { calls.push([method, params]); if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
    if (method === 'session.messages') { const chat = useApp.getState().chats.s; return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] }; }
    if (method === 'account.usage') return useApp.getState().accountUsage;
    return method === 'session.setMode' ? session({ permissionMode: (params as { mode: never }).mode }) : {}; }) } as unknown as Connection;
  return { conn, calls };
}
const thread = [
  m('1', 'user', [{ type: 'text', text: 'go' }]),
  m('2', 'assistant', [{ type: 'text', text: 'Editing.' }, { type: 'tool_use', id: 'e', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'old', new_string: 'new\nline' } }, { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'pnpm test' } }]),
  m('3', 'tool', [{ type: 'tool_result', id: 'b', output: 'fail 1', isError: true }]),
];
const setup = (pending: Permission[], labs: unknown, over: Partial<Session> = {}) => {
  useApp.setState({ conn: 'online', hosts: [], sessions: { s: session(over) }, projects: [], attention: [], labs: labs as never,
    chats: { s: { messages: thread, pending, streaming: {}, loaded: true } }, safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
};
const on = [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }];
const view = async (conn: Connection) => render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={liveMac(conn)} /></SafeAreaProvider>);

describe('Phone chat v2 (IDX-746 P6)', () => {
  // The first render loads the whole screen; on a busy CI box that can pass jest's 5 s default. Fake timers only where the hold needs them.
  jest.setTimeout(30_000);
  afterEach(() => { cleanup(); dropMac(); jest.useRealTimers(); jest.restoreAllMocks(); useApp.setState({ conn: 'online', compat: null }); });

  it('On: tool steps are cards; a tap opens a read-only diff or the output tail', async () => {
    setup([], on);
    await view(fakeConn().conn);
    // The turn is over: the failed last step stands in the open, the rest are folded into one line (ticket 1904).
    expect(screen.getAllByTestId('step')).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('tool-fold-toggle'));
    expect(screen.getAllByTestId('step')).toHaveLength(2);
    await fireEvent.press(screen.getByTestId('tool-e'));
    expect(screen.getAllByTestId('diff-add')).toHaveLength(2);
    expect(screen.getAllByTestId('diff-del')).toHaveLength(1);
    // A failed step leads with one plain sentence; the command and log are behind "Show details" (not open from the start).
    expect(screen.getByTestId('step-failed-sentence')).toBeTruthy();
    expect(screen.queryByTestId('tool-output')).toBeNull();
    await fireEvent.press(screen.getByTestId('tool-b'));
    expect(screen.getByTestId('tool-output')).toHaveTextContent(/fail 1/);
    expect(screen.getByTestId('output-error')).toBeTruthy();
    expect(screen.queryByTestId('output-line')).toBeNull();
    await fireEvent.press(screen.getByTestId('tool-b'));
    expect(screen.queryByTestId('tool-output')).toBeNull();
  });

  it('a failed run: the plain sentence comes first, raw text only behind Show details, Retry and Ask agent to fix under it', async () => {
    const log = ['ok 1 test', 'FAIL gateway.test.ts > pairs 25: expected token', 'FAIL gateway.test.ts > pairs 26: expected token', 'FAIL gateway.test.ts > pairs 27: expected token'].join('\n');
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session({ status: 'error' }) }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [m('1', 'user', [{ type: 'text', text: 'run the tests' }]), m('2', 'assistant', [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'pnpm -r test --reporter=verbose' } }]), m('3', 'tool', [{ type: 'tool_result', id: 'b', output: log, isError: true }])], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    const { conn, calls } = fakeConn();
    await view(conn);
    expect(screen.getByTestId('step-failed-sentence')).toHaveTextContent('3 tests failed in gateway.test.ts.');
    expect(screen.queryByText(/FAIL gateway/)).toBeNull();
    expect(screen.queryByText(/Ran pnpm/)).toBeNull();
    expect(screen.getByTestId('tool-b')).toHaveTextContent(PHONE_CHAT_V2.copy.showDetails);
    await act(async () => { await fireEvent.press(screen.getByTestId('error-ask-fix')); });
    expect(calls.filter(([k]) => k === 'session.send').at(-1)).toEqual(['session.send', { id: 's', input: { text: PHONE_CHAT_V2.copy.askFixText, clientId: expect.any(String) } }]);
    // His own new message stands there now instead of the failed line; once its row has arrived the line is back.
    await act(async () => { forgetSent(); });
    await act(async () => { await fireEvent.press(screen.getByTestId('error-retry')); });
    expect(calls.filter(([k]) => k === 'session.send').at(-1)).toEqual(['session.send', { id: 's', input: { text: 'run the tests', clientId: expect.any(String) } }]);
    await fireEvent.press(screen.getByTestId('tool-b'));
    expect(screen.getByTestId('tool-output')).toHaveTextContent(/FAIL gateway.test.ts/);
  });

  it('Stop is a round neutral button with a square (phone v2: no word), named Stop for VoiceOver, never red', async () => {
    setup([], on, { status: 'working' });
    await view(fakeConn().conn);
    const stop = screen.getByTestId('stop');
    expect(stop).toHaveAccessibleName('Stop');
    const flat = StyleSheet.flatten(stop.props.style) as { backgroundColor?: string; width: number; borderRadius: number };
    expect(flat.borderRadius).toBeGreaterThanOrEqual(flat.width / 2);
    expect(flat.backgroundColor).not.toBe(PALETTES.light['danger-surface']);
    expect(flat.backgroundColor).not.toBe(PALETTES.dark['danger-surface']);
  });

  it('while it runs: the step shows once, in present tense, with a spinner; no past-tense twin in the thread', async () => {
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session({ status: 'working' }) }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [m('1', 'user', [{ type: 'text', text: 'go' }]), m('2', 'assistant', [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'pnpm test footer' } }])], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    await view(fakeConn().conn);
    expect(screen.getByTestId('live-line')).toHaveTextContent(/^Running pnpm test footer/);
    expect(screen.getByTestId('live-line-spinner')).toBeTruthy();
    expect(screen.queryByText(/Ran pnpm test footer/)).toBeNull();
    expect(screen.queryByTestId('step')).toBeNull();
  });

  it('parallel steps: the live line counts them and lists each one; none vanishes', async () => {
    const reads = ['a.ts', 'b.ts', 'c.ts'].map((f, i) => ({ type: 'tool_use' as const, id: `r${i}`, name: 'Read', input: { file_path: `/p/${f}` } }));
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session({ status: 'working' }) }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [m('1', 'user', [{ type: 'text', text: 'go' }]), m('2', 'assistant', reads)], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    await view(fakeConn().conn);
    expect(screen.getByTestId('live-line')).toHaveTextContent(new RegExp(`^${PHONE_CHAT_V2.copy.runningMany(3)}`));
    expect(screen.queryByTestId('step')).toBeNull();
    // A tap on the line above the box opens this turn's steps.
    await fireEvent.press(screen.getByTestId('live-line'));
    for (const id of ['r0', 'r1', 'r2']) expect(screen.getByTestId(`tool-${id}`)).toBeTruthy();
    for (const f of ['a.ts', 'b.ts', 'c.ts']) expect(screen.getByTestId('live-steps')).toHaveTextContent(new RegExp(f.replace('.', '\\.')), { exact: false });
  });

  it('finished steps are not folded into a line that reads as done while the turn still runs', async () => {
    const cmds = ['a', 'b'].map((x, i) => ({ type: 'tool_use' as const, id: `c${i}`, name: 'Bash', input: { command: x } }));
    const done = ['c0', 'c1'].map((id) => ({ type: 'tool_result' as const, id, output: 'ok', isError: false }));
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session({ status: 'working' }) }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [m('1', 'user', [{ type: 'text', text: 'go' }]), m('2', 'assistant', cmds), m('3', 'tool', done)], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    await view(fakeConn().conn);
    expect(screen.queryByTestId('tool-fold')).toBeNull();
    expect(screen.queryByText(/Ran 2 commands|Done/)).toBeNull();
    expect(screen.getByTestId('live-line')).toBeTruthy();
  });

  it('under a failed run the first button says "Send again" (it resends the message, it does not retry the step) and keeps room below', async () => {
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session({ status: 'error' }) }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [m('1', 'user', [{ type: 'text', text: 'run it' }])], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    await view(fakeConn().conn);
    expect(screen.getByTestId('error-retry')).toHaveAccessibleName(PHONE_CHAT_V2.copy.sendAgain);
    const flat = StyleSheet.flatten(screen.getByTestId('run-failed').props.style) as { paddingBottom?: number };
    expect(flat.paddingBottom).toBeGreaterThan(0);
  });

  it('renders headings and an open code fence, and a long-press copies the answer', async () => {
    const answer = '## Shipped\n\nSee `apps/mobile/src/theme.ts`.\n\n```ts\nconst n = 1';
    // IDX-942: half-streamed text shows only while the chat works (a refresh drops it once the chat stopped).
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session({ status: 'working' }) }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [m('2', 'assistant', [{ type: 'text', text: answer }, { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'pnpm test' } }]), m('3', 'tool', [{ type: 'tool_result', id: 'b', output: Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'), isError: false }])], pending: [], streaming: { stream1: '```sh\necho hi' }, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      (buttons as Array<{ text?: string; onPress?: () => void }> | undefined)?.find((b) => b.text === PHONE_CHAT_V2.copy.copyAnswer)?.onPress?.();
    });
    await view(fakeConn().conn);
    expect(screen.getByText('Shipped')).toBeTruthy();
    expect(screen.queryByText(/## Shipped/)).toBeNull();
    expect(screen.getAllByTestId('code-block').length).toBeGreaterThan(0);
    expect(screen.getByText('echo hi')).toBeTruthy();
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((o, pick) => pick(o.options.indexOf(PHONE_CHAT_V2.copy.share)));
    await act(async () => { fireEvent(screen.getAllByTestId('msg-agent-text')[0]!, 'longPress'); });
    expect(share).toHaveBeenCalledWith({ message: answer });
    await fireEvent.press(screen.getByTestId('tool-fold-toggle'));
    await fireEvent.press(screen.getByTestId('tool-b'));
    expect(screen.getByTestId('output-hidden')).toHaveTextContent(PHONE_CHAT_V2.copy.earlierLines(8));
  });

  it('low risk: the decision sits on the message box, Allow waits on Undo, words are Allow then Deny, no always-allow', async () => {
    jest.useFakeTimers();
    setup([perm('p1', 'safe'), perm('p2', 'caution')], on);
    const { conn, calls } = fakeConn();
    await view(conn);
    const flow = screen.getByTestId('flow-approval');
    expect(screen.getByTestId('chat-thread')).not.toContainElement(flow);
    expect(screen.getByTestId('permission-scroll')).toBeTruthy();
    expect(screen.getByTestId('risk-pill')).toBeTruthy();
    expect(screen.getByTestId('approval-more')).toHaveTextContent(PHONE_CHAT_V2.copy.more(1));
    // Allow is offered once the capped card is measured with nothing scrolled out of it.
    expect(screen.getByTestId('allow')).toHaveTextContent(PHONE_WORDS.buttons.review);
    await act(async () => {
      fireEvent(screen.getByTestId('permission-scroll'), 'layout', { nativeEvent: { layout: { height: 150 } } });
      fireEvent(screen.getByTestId('permission-scroll'), 'contentSizeChange', 300, 150);
    });
    expect(screen.getByTestId('allow')).toHaveTextContent(PHONE_CHAT_V2.copy.allow);
    expect(screen.getByTestId('deny')).toHaveTextContent(PHONE_CHAT_V2.copy.deny);
    expect(screen.queryByText(/always/i)).toBeNull();
    await act(async () => { await fireEvent.press(screen.getByTestId('allow')); });
    expect(calls.filter(([k]) => k === 'session.answerPermission')).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(calls.at(-1)).toEqual(['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]);
  });

  it('ticket 1929: Other answer can be typed with the keyboard up, and the words are what is sent', async () => {
    const handlers: Record<string, Array<(e: object) => void>> = {};
    const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: (e: object) => void) => { (handlers[name] ??= []).push(fn); return { remove: () => undefined }; }) as never);
    setup([perm('q1', 'safe', { tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which branch?', options: [{ label: 'main' }, { label: 'dev' }] }] } } as never)], on);
    const { conn, calls } = fakeConn();
    await view(conn);
    await act(async () => { handlers.keyboardWillShow?.forEach((f) => f({ endCoordinates: { height: 336 } })); });
    await act(async () => { fireEvent.changeText(screen.getByTestId('question-other'), 'release'); });
    await act(async () => { handlers.keyboardWillHide?.forEach((f) => f({ endCoordinates: { height: 336 } })); });
    await act(async () => { handlers.keyboardWillShow?.forEach((f) => f({ endCoordinates: { height: 336 } })); });
    expect(screen.getByTestId('question-other').props.value).toBe('release');
    await act(async () => { await fireEvent.press(screen.getByTestId('question-send')); });
    expect(calls.filter(([m]) => m === 'session.answerPermission').at(-1)?.[1]).toMatchObject({ permissionId: 'q1', answers: { 'Which branch?': 'release' } });
    spy.mockRestore();
  });

  it('medium, command cut off on the card: Allow opens a sheet with the whole command; only that button sends (IDX-1343)', async () => {
    const cut = Array.from({ length: 12 }, (_, i) => `pnpm --filter pkg-${i} run build`).join('\n');
    setup([perm('p1', 'caution', { input: { command: cut } })], on);
    const { conn, calls } = fakeConn();
    await view(conn);
    expect(screen.getByTestId('risk-pill')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-confirm-command-text').props.accessibilityLabel).toMatch(/pkg-11/); // the command itself; what is drawn holds its words together
    expect(calls.filter(([k]) => k === 'session.answerPermission')).toHaveLength(0);
    await act(async () => { await fireEvent.press(screen.getByTestId('allow-confirm-send')); });
    expect(calls.filter(([k]) => k === 'session.answerPermission')).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]]);
  });

  it('serious: the card says Review (not Allow); one tap on Allow in the sheet sends it (IDX-1343: no hold)', async () => {
    setup([perm('p1', 'serious')], on);
    const { conn, calls } = fakeConn();
    await view(conn);
    expect(screen.getByTestId('risk-pill')).toBeTruthy();
    expect(screen.getByTestId('allow')).toHaveTextContent(PHONE_NATIVE.needs.review);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-serious-command-text').props.accessibilityLabel).toBe('pnpm -r test');
    expect(calls.filter(([k]) => k === 'session.answerPermission')).toHaveLength(0);
    await act(async () => { await fireEvent.press(screen.getByTestId('allow-confirm-send')); });
    expect(calls.filter(([k]) => k === 'session.answerPermission')).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]]);
  });

  for (const level of ['safe', 'caution', 'serious'] as const) {
    it(`IDX-1163: Deny comes before ${level === 'serious' ? 'Review' : 'Allow'} (${level} risk)`, async () => {
      setup([perm('p1', level)], on);
      await view(fakeConn().conn);
      const deny = (await screen.findAllByTestId('deny')).at(-1)!;
      const allow = screen.getAllByTestId('allow').at(-1)!;
      const kids = deny.parent!.children;
      expect(kids.indexOf(deny)).toBeGreaterThanOrEqual(0);
      expect(kids.indexOf(deny)).toBeLessThan(kids.indexOf(allow));
    });
  }

  it('Deny is one tap', async () => {
    setup([perm('p1', 'caution')], on);
    const next = fakeConn();
    await view(next.conn);
    await act(async () => { await fireEvent.press(screen.getAllByTestId('deny').at(-1)!); });
    expect(next.calls.at(-1)).toEqual(['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'deny' }]);
  });

  it('IDX-942: an answered request never leaves the next one disabled (no busy carried over, none left on when the event is lost)', async () => {
    setup([perm('p1', 'caution'), perm('p2', 'caution')], on);
    const next = fakeConn();
    await view(next.conn);
    await act(async () => { await fireEvent.press(screen.getAllByTestId('deny').at(-1)!); });
    // The first answer's resolving event never arrives: its own buttons work again.
    expect(screen.getAllByTestId('deny').at(-1)!.props.accessibilityState).toMatchObject({ disabled: false });
    // It does arrive: the next request is the card now, and it is not born disabled.
    await act(async () => { useApp.setState((st) => ({ chats: { ...st.chats, s: { ...st.chats.s!, pending: [perm('p2', 'caution')] } } })); });
    expect(screen.getAllByTestId('deny').at(-1)!.props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('IDX-942: offline, a chat last known as working shows no live Working line', async () => {
    setup([], on, { status: 'working' });
    useApp.setState({ conn: 'offline' });
    await view(fakeConn().conn);
    expect(screen.queryByTestId('chat-working')).toBeNull();
  });

  it('offline every answer is off and says why', async () => {
    setup([perm('p2', 'safe')], on);
    useApp.setState({ conn: 'offline' });
    await view(fakeConn().conn);
    expect(screen.getByTestId('allow').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('model / mode sheet: model is plain text, mode switches, Bypass asks first, Stop stays in the composer', async () => {
    setup([], on, { status: 'working' });
    const { conn, calls } = fakeConn();
    await view(conn);
    expect(screen.getByTestId('stop')).toBeTruthy();
    expect(screen.queryByTestId('voice')).toBeNull();
    // The model and mode chips open their own picker; the info button opens the details with both rows.
    await fireEvent.press(screen.getByTestId('chat-title'));
    expect(screen.getByTestId('sheet-model')).toHaveTextContent(/Opus/);
    expect(screen.queryByTestId('mode-auto')).toBeNull();
    expect(screen.queryByTestId('mode-dont-ask')).toBeNull();
    await fireEvent.press(screen.getByTestId('sheet-mode'));
    await act(async () => { await fireEvent.press(screen.getByTestId('mode-plan')); });
    expect(calls.filter(([k]) => k === 'session.setMode').at(-1)).toEqual(['session.setMode', { id: 's', mode: 'plan' }]);
    // IDX-1113: Run without asking is listed with the desktop's words and, with the phone's own confirmation, can be chosen. Under the Mac-only setting the row is dimmed and says why.
    expect(screen.getByTestId('mode-bypass')).toHaveTextContent(/Run without asking/);
    expect(screen.getByTestId('mode-bypass').props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(screen.getByTestId('settings-back'));
    await fireEvent.press(screen.getByTestId('settings-done'));
    // Ticket 2000: the words under the message box open the same choices, only while typing.
    expect(screen.queryByTestId('box-mode')).toBeNull();
    await fireEvent(screen.getByTestId('composer'), 'focus');
    expect(screen.getByTestId('box-model-text')).toHaveTextContent(/Opus/);
    await fireEvent.press(screen.getByTestId('box-mode'));
    await fireEvent.press(screen.getByTestId('mode-bypass'));
    expect(screen.getByTestId('bypass-confirm')).toBeTruthy();
    expect(calls.filter(([k]) => k === 'session.setMode')).toHaveLength(1);
    // IDX-1343: one tap on the plain confirm (no Face ID); the call carries the flag the Mac checks.
    await act(async () => { await fireEvent.press(screen.getByTestId('bypass-ok')); });
    expect(calls.filter(([k]) => k === 'session.setMode').at(-1)).toEqual(['session.setMode', { id: 's', mode: 'bypass', confirmBypass: true }]);
  });

  it('the settings sheet has no Stop or Continue; Stop stays on the composer while the chat works', async () => {
    setup([], on, { status: 'working' });
    const { conn } = fakeConn();
    await view(conn);
    expect(screen.queryByTestId('voice')).toBeNull();
    expect(screen.getByTestId('stop')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chat-title'));
    expect(screen.queryByTestId('sheet-stop')).toBeNull();
    expect(screen.queryByTestId('sheet-continue')).toBeNull();
  });

  it('offline Send says why and keeps the message; it goes once the Mac is back', async () => {
    setup([], on);
    const { conn, calls } = fakeConn();
    useApp.setState({ conn: 'offline' });
    await view(conn);
    // With nothing typed the mic has the right edge (ticket 1899); Send appears with something to send.
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'hello'); });
    expect(screen.getByTestId('send').props.accessibilityHint).toBe(PHONE_NATIVE.chat.offline);
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    expect(calls.filter(([k]) => k === 'session.send')).toHaveLength(0);
    expect(screen.getByTestId('outgoing')).toHaveTextContent(/hello/);
    await act(async () => { macBack(); });
    await act(async () => { await Promise.resolve(); });
    expect(calls.filter(([k, p]) => k === 'session.send' && (p as { input: { text: string } }).input.text === 'hello')).toHaveLength(1);
  });

  it('a send the Mac refuses stays on the phone with a plain reason', async () => {
    setup([], on);
    const conn = { call: jest.fn(async (method: string) => {
      if (method === 'session.send') throw new Error('Forbidden');
      if (method === 'session.messages') { const chat = useApp.getState().chats.s; return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] }; }
      return {};
    }) } as unknown as Connection;
    await view(conn);
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'hello'); });
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    expect(await screen.findByTestId('outgoing-reason')).toHaveTextContent(/This phone cannot do that/);
    expect(screen.getByTestId('outgoing-retry')).toBeTruthy();
    // A send the Mac refused is marked failed (the Inbox badge reads it).
    expect(phoneOutbox.failed()).toEqual(['s']);
  });

  it('a raw RPC error of any other call is a plain sentence until Details', async () => {
    setup([], on, { status: 'working' });
    const conn = { call: jest.fn(async (method: string) => {
      if (method === 'session.interrupt') throw new Error('Forbidden');
      if (method === 'session.messages') { const chat = useApp.getState().chats.s; return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] }; }
      return {};
    }) } as unknown as Connection;
    await view(conn);
    await act(async () => { await fireEvent.press(screen.getByTestId('stop')); });
    expect(screen.getByTestId('chat-error')).toHaveTextContent(/This phone cannot do that/);
    expect(screen.queryByTestId('chat-error-raw')).toBeNull();
    await fireEvent.press(screen.getByTestId('chat-error-details'));
    expect(screen.getByTestId('chat-error-raw')).toHaveTextContent('Forbidden');
  });

  it('the model chip uses the Mac display name and the sheet shows the full name', async () => {
    const id = 'claude-opus-4-5-very-long-identifier';
    setup([], on, { model: id, profileId: 'acct' });
    const conn = { call: jest.fn(async (method: string) => {
      if (method === 'account.models') return { models: [{ value: id, displayName: 'Opus 4.5' }], source: 'cli' };
      if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
      if (method === 'session.messages') { const chat = useApp.getState().chats.s; return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] }; }
      return {};
    }) } as unknown as Connection;
    await view(conn);
    await act(async () => { await Promise.resolve(); });
    // The model is a row in "This chat": the Mac's display name; its picker lists the full name.
    await fireEvent.press(screen.getByTestId('chat-title'));
    expect(screen.getByTestId('sheet-model')).toHaveTextContent(/Opus 4.5/);
    // IDX-1689: a Mac that has not said it has `chat.model` (compat unknown) gets no picks; the page names the model.
    await fireEvent.press(screen.getByTestId('sheet-model'));
    expect(screen.getByTestId('sheet-model-current')).toHaveTextContent('Opus 4.5');
    expect(screen.queryByTestId(`sheet-model-${id}`)).toBeNull();
  });

  const modelConn = (models: Array<{ value: string; displayName: string; description?: string }>, refusal?: string) => {
    const calls: Array<[string, unknown]> = [];
    const conn = { call: jest.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === 'account.models') return { models, source: 'cli' };
      if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
      if (method === 'session.setModel') { if (refusal) throw new Error(refusal); return session({ model: (params as { model: string }).model, profileId: 'acct' }); }
      if (method === 'session.messages') { const chat = useApp.getState().chats.s; return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] }; }
      return {};
    }) } as unknown as Connection;
    return { conn, calls };
  };
  const newMac = { features: new Set(['chat.model']) } as never;
  const openModelPage = async () => {
    await act(async () => { await Promise.resolve(); });
    await fireEvent.press(screen.getByTestId('chat-title'));
    await fireEvent.press(screen.getByTestId('sheet-model'));
  };

  it('IDX-1689: on a Mac with chat.model the model page lists the CLI list and a pick calls session.setModel', async () => {
    setup([], on, { model: 'opus', profileId: 'acct' });
    useApp.setState({ compat: newMac });
    const { conn, calls } = modelConn([{ value: 'opus', displayName: 'Opus' }, { value: 'sonnet', displayName: 'Sonnet' }]);
    await view(conn);
    await openModelPage();
    await fireEvent.press(screen.getByTestId('sheet-model-sonnet'));
    await act(async () => { await Promise.resolve(); });
    expect(calls.filter(([m]) => m === 'session.setModel')).toEqual([['session.setModel', { id: 's', model: 'sonnet' }]]);
    expect(useApp.getState().sessions.s?.model).toBe('sonnet');
  });

  it('IDX-1689: the Mac\'s refusal is shown as written', async () => {
    setup([], on, { model: 'opus', profileId: 'acct' });
    useApp.setState({ compat: newMac });
    const refused = modelConn([{ value: 'opus', displayName: 'Opus' }, { value: 'sonnet', displayName: 'Sonnet' }], 'This model is billed per token. Pick it on the Mac.');
    await view(refused.conn);
    await openModelPage();
    await fireEvent.press(screen.getByTestId('sheet-model-sonnet'));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('settings-error')).toHaveTextContent('This model is billed per token. Pick it on the Mac.');
  });

  it('IDX-1689: a billed account gets no picks on the model page', async () => {
    setup([], on, { model: 'opus', profileId: 'acct' });
    useApp.setState({ compat: newMac, profiles: [{ id: 'acct', provider: 'claude', label: 'API', metered: true }] as never });
    await view(modelConn([{ value: 'opus', displayName: 'Opus' }, { value: 'sonnet', displayName: 'Sonnet' }]).conn);
    await openModelPage();
    expect(screen.getByTestId('sheet-model-current')).toBeTruthy();
    expect(screen.queryByTestId('sheet-model-sonnet')).toBeNull();
  });

  it('a long chat paints a window of rows, not every message', async () => {
    const messages = Array.from({ length: 300 }, (_, i) => m(`m${i}`, i % 2 === 0 ? 'user' : 'assistant', [{ type: 'text', text: `line ${i}` }]));
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session() }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages, pending: [], streaming: {}, loaded: true } }, safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
    const t0 = Date.now();
    await view(fakeConn().conn);
    const ms = Date.now() - t0;
    const shown = screen.queryAllByTestId('msg-user').length + screen.queryAllByTestId('msg-agent').length;
    expect(shown).toBeLessThan(80);
    expect(shown).toBeGreaterThan(0);
    expect(ms).toBeLessThan(8000);
  });
});
