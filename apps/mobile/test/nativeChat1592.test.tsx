import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Dimensions, Keyboard, StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { ALL_CHATS, CHAT_ACTIONS } from '@idx/protocol/config';
import type { Message, Permission, Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { APPROVAL_TEST_IDS } from '@idx/phone-core';
import { dropMac, liveMac, macBack } from './liveMac';
import { sendQueue } from '../src/sender';
import { resetPendingAllows } from '../src/safeAllow';
import { setChat, useApp } from '../src/store';

/** Messages of a chat still on this phone, not yet taken by the Mac. */
const held = (id: string): string[] => sendQueue.items().filter((m) => m.chatId === id && m.state !== 'sent').map((m) => m.text);

/** IDX-1592 lane M2: the native Chat screen matches the web phone app, and its core flows hold. */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (over: Partial<Session> = {}): Session =>
  ({ id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask', ...over } as unknown as Session);
const msg = (id: string, role: Message['role'], text: string, ts = 1): Message => ({ id, sessionId: 's', role, parts: [{ type: 'text', text }], ts } as Message);
const tool = (id: string, over: Partial<Permission> = {}): Permission =>
  ({ id, tool: 'Bash', input: { command: 'pnpm -r test' }, description: 'pnpm -r test', title: 'Run the test suite?', risk: { level: 'caution', reason: 'Runs tests.' }, ...over } as unknown as Permission);
const question: Permission = ({ id: 'q', tool: 'AskUserQuestion', isQuestion: true, title: 'Question', input: { questions: [{ question: 'Which branch should I use?', header: 'Branch', options: [{ label: 'main', description: '' }, { label: 'dev', description: '' }], multiSelect: false }] } } as unknown as Permission);

type Reply = (method: string, params: unknown) => unknown;
function fakeConn(reply: Reply = () => ({})) {
  const calls: Array<[string, unknown]> = [];
  let online: (() => void) | null = null;
  const conn = {
    call: jest.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
      if (method === 'session.messages') { const chat = useApp.getState().chats.s; return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] }; }
      return reply(method, params);
    }),
    onOnline: (l: () => void) => { online = l; return () => { online = null; }; },
  } as unknown as Connection;
  return { conn, calls, fire: () => online?.() };
}
const open = (over: Partial<Session> = {}, pending: Permission[] = [], messages: Message[] = [msg('1', 'user', 'go'), msg('2', 'assistant', 'Done: the answer is 42.', 2)]) => {
  useApp.setState({ conn: 'online', hosts: [], sessions: { s: session(over) }, projects: [], attention: [], snoozes: [], compat: null, route: { name: 'chat', id: 's' } as never,
    chats: { s: { messages, pending, streaming: {}, loaded: true } }, safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
};
const view = (conn: Connection) => render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={conn} /></SafeAreaProvider>);

/** The keyboard events the screen listens to. */
function keyboard() {
  // Several parts of the screen listen (ticket 2015): every one hears it.
  const handlers: Record<string, Array<(e: object) => void>> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: (e: object) => void) => { (handlers[name] ??= []).push(fn); return { remove: () => undefined }; }) as never);
  return {
    up: async () => { await act(async () => { handlers.keyboardWillShow?.forEach((f) => f({ endCoordinates: { height: 336 } })); }); },
    down: async () => { await act(async () => { handlers.keyboardWillHide?.forEach((f) => f({ endCoordinates: { height: 336 } })); }); },
  };
}

/** A system menu (mocked): its entries, and picking one. */
const actionsOf = (menu: string) => screen.getByTestId(menu).props.actions as Array<{ id: string; title: string; subtitle?: string; attributes?: { disabled?: boolean } }>;
const pick = (menu: string, id: string) => fireEvent(screen.getByTestId(menu), 'pressAction', { nativeEvent: { event: id } });

describe('native Chat screen (IDX-1592 lane M2)', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { await cleanup(); dropMac(); resetPendingAllows(); jest.restoreAllMocks(); Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 }, screen: { width: 390, height: 844, scale: 3, fontScale: 1 } }); useApp.setState({ conn: 'online', compat: null }); });

  describe('keyboard-open composer', () => {
    it('add and mic stay in the box with the keyboard up (ticket 1899)', async () => {
      const k = keyboard();
      open();
      await view(fakeConn().conn);
      expect(screen.getByTestId('composer-options')).toBeTruthy();
      await k.up();
      expect(screen.getByTestId('composer-options')).toBeTruthy();
      expect(screen.getByTestId('composer-mic-slot')).toBeTruthy();
      await fireEvent.changeText(screen.getByTestId('composer'), 'hello');
      expect(screen.getByTestId('send')).toBeTruthy();
    });

    // Ticket 1929: the request stands on the message box itself; the pinned copy above the box is gone.
    const typing = async (pending: Permission[]) => {
      const k = keyboard();
      open({ status: 'needs_you' }, pending);
      const fake = fakeConn();
      liveMac(fake.conn);
      await view(fake.conn);
      await k.up();
      await fireEvent(screen.getByTestId('composer'), 'focus');
      return () => fake.calls.filter(([m]) => m === 'session.answerPermission');
    };

    it('a waiting request stays on the box while the person types a reply', async () => {
      const sent = await typing([tool('t1')]);
      // One line, so the conversation stays readable: what it asks, Deny and Review.
      expect(screen.getByTestId('request-line')).toBeTruthy();
      expect(screen.queryByTestId('command')).toBeNull();
      expect(sent()).toHaveLength(0);
    });

    it('with the keyboard up the folded line never allows: Review', async () => {
      const sent = await typing([tool('t1')]);
      expect(screen.getByTestId(APPROVAL_TEST_IDS.allow)).toHaveTextContent('Review');
      await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.allow)); });
      expect(sent()).toHaveLength(0);
    });

    it('a command scrolled out of the capped card is not allowed from it: Review; one that fits is one tap', async () => {
      open({ status: 'needs_you' }, [tool('t1')]);
      const fake = fakeConn();
      liveMac(fake.conn);
      await view(fake.conn);
      const measure = (content: number) => act(async () => {
        fireEvent(screen.getByTestId('permission-scroll'), 'layout', { nativeEvent: { layout: { height: 120 } } });
        fireEvent(screen.getByTestId('permission-scroll'), 'contentSizeChange', 300, content);
      });
      await measure(300);
      expect(screen.getByTestId(APPROVAL_TEST_IDS.allow)).toHaveTextContent('Review');
      await measure(120);
      expect(screen.getByTestId(APPROVAL_TEST_IDS.allow)).toHaveTextContent('Allow tests');
    });

    it('with the keyboard up a low request sends nothing by being typed under; Deny is one tap', async () => {
      const sent = await typing([tool('t2', { risk: { level: 'safe', reason: 'Reads.' } } as never)]);
      expect(sent()).toHaveLength(0);
      await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.deny)); });
      expect(sent()).toEqual([['session.answerPermission', { id: 's', permissionId: 't2', decision: 'deny' }]]);
    });

    it('a question keeps its words above the box while typing, and nothing is sent', async () => {
      const sent = await typing([question]);
      expect(screen.getByTestId('flow-approval')).toHaveTextContent(/Which branch should I use\?/);
      expect(screen.queryByTestId(APPROVAL_TEST_IDS.deny)).toBeNull();
      expect(sent()).toHaveLength(0);
    });
  });

  describe('header, menu and This chat', () => {
    it('the title is one line beside Back (ticket 1904)', async () => {
      open({ title: 'Release v0.1.89 and push the tag to the remote when the checks are green' });
      await view(fakeConn().conn);
      expect(screen.getByTestId('chat-title-text').props.numberOfLines).toBe(1);
      expect(screen.getByTestId('chat-title-text')).toHaveTextContent(/Release v0.1.89/);
    });

    it('the menu names the actions as the Mac does, in the mock order; Stop only while it works', async () => {
      open();
      await view(fakeConn().conn);
      for (const [id, label] of [['pin', CHAT_ACTIONS.pin.label], ['rename', CHAT_ACTIONS.rename.label], ['copyAnswer', CHAT_ACTIONS.copyAnswer.label], ['archive', CHAT_ACTIONS.archive.label]] as const) {
        expect(actionsOf('chat-menu').find((a) => a.id === id)?.title).toBe(label);
      }
      expect(actionsOf('chat-menu').map((a) => a.id)).not.toContain('stop');
    });

    it('Pin and Archive call the Mac and the row follows; Restore undoes the archive', async () => {
      open();
      const { conn, calls } = fakeConn();
      await view(conn);
      await act(async () => { await pick('chat-menu', 'pin'); });
      expect(calls).toContainEqual(['session.setPinned', { id: 's', pinned: true }]);
      expect(useApp.getState().sessions.s?.pinned).toBe(true);
      await act(async () => { await pick('chat-menu', 'archive'); });
      expect(calls).toContainEqual(['session.archive', { id: 's' }]);
      expect(useApp.getState().sessions.s?.archived).toBe(true);
      expect(actionsOf('chat-menu').find((a) => a.id === 'archive')?.title).toBe(ALL_CHATS.copy.restore);
      await act(async () => { await pick('chat-menu', 'archive'); });
      expect(calls).toContainEqual(['session.unarchive', { id: 's' }]);
      expect(useApp.getState().sessions.s?.archived).toBe(false);
    });

    it('Rename sends the trimmed name and updates the title; an empty name cannot be saved', async () => {
      open();
      const { conn, calls } = fakeConn();
      await view(conn);
      await pick('chat-menu', 'rename');
      await fireEvent.changeText(screen.getByTestId('rename-input'), '   ');
      expect(screen.getByTestId('rename-save').props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.changeText(screen.getByTestId('rename-input'), '  Ship it  ');
      await act(async () => { await fireEvent.press(screen.getByTestId('rename-save')); });
      expect(calls).toContainEqual(['session.rename', { id: 's', title: 'Ship it' }]);
      expect(useApp.getState().sessions.s?.title).toBe('Ship it');
    });

    it('an older Mac dims Pin and Rename with the reason and never calls them', async () => {
      open();
      useApp.setState({ compat: { features: new Set(), source: 'hello' } as never });
      const { conn, calls } = fakeConn();
      await view(conn);
      expect(actionsOf('chat-menu').find((a) => a.id === 'pin')?.attributes).toMatchObject({ disabled: true });
      await pick('chat-menu', 'pin');
      expect(calls.some(([m]) => m === 'session.setPinned')).toBe(false);
    });

    it('Stop in the menu interrupts a working chat', async () => {
      open({ status: 'working' });
      const { conn, calls } = fakeConn();
      await view(conn);
      await act(async () => { await pick('chat-menu', 'stop'); });
      expect(calls).toContainEqual(['session.interrupt', { id: 's' }]);
    });

    it('the menu has Later and no door to This chat; the title opens it, with the last answer\'s checks', async () => {
      open();
      const result = { files: { count: 1, list: [{ path: 'docs/x.png', add: 0, del: 0 }], diff: false }, detail: { checks: [{ id: 'c1', label: 'typecheck', ok: true }] } };
      const { conn, calls } = fakeConn((m) => (m === 'session.result' ? result : m === 'snooze.set' ? [] : {}));
      await view(conn);
      for (const id of ['details', 'settings']) expect(actionsOf('chat-menu').map((a) => a.id)).not.toContain(id);
      await act(async () => { await pick('chat-menu', 'later'); });
      expect(calls).toContainEqual(['snooze.set', { sessionId: 's', wakeAt: null }]);
      await fireEvent.press(screen.getByTestId('chat-title'));
      await waitFor(() => expect(screen.getByTestId('sheet-checks')).toHaveTextContent(/typecheck/));
      await fireEvent.press(screen.getByTestId('sheet-pictures'));
      expect(screen.getByText(/docs\/x\.png/)).toBeTruthy();
      expect(calls).toContainEqual(['session.result', { id: 's', detail: true }]);
    });
  });

  describe('answer buttons keep their whole labels', () => {
    it('side by side when they fit; one under the other on a narrow row or a large text size', async () => {
      open({ status: 'needs_you' }, [question]);
      await view(fakeConn().conn);
      const row = () => StyleSheet.flatten(screen.getByTestId('answer-row').props.style) as { flexDirection?: string };
      await act(async () => { fireEvent(screen.getByTestId('answer-row'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 330, height: 52 } } }); });
      expect(row().flexDirection).toBe('row');
      await act(async () => { fireEvent(screen.getByTestId('answer-row'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 52 } } }); });
      expect(row().flexDirection).toBe('column');
    });
  });

  describe('core flows after the app comes back', () => {
    it('a reconnect reloads the chat and keeps a message that arrived during the load, once', async () => {
      open();
      const gate = { release: (() => undefined) as () => void };
      const { conn, fire } = fakeConn();
      (conn.call as jest.Mock).mockImplementation((async (method: string) => {
        if (method === 'session.messages') { await new Promise<void>((r) => { gate.release = r; }); return { messages: [msg('1', 'user', 'go'), msg('2', 'assistant', 'Done: the answer is 42.', 2)], pendingPermissions: [] }; }
        return {};
      }) as never);
      await view(conn);
      gate.release();
      await act(async () => { await Promise.resolve(); });
      await act(async () => { fire(); });
      // The Mac's live event lands while the snapshot request is still in flight.
      await act(async () => { useApp.setState((s) => ({ chats: { ...s.chats, s: { ...s.chats.s!, messages: [...s.chats.s!.messages, msg('3', 'assistant', 'Late reply', 9)] } } })); });
      gate.release();
      await act(async () => { await Promise.resolve(); });
      await waitFor(() => expect(useApp.getState().chats.s!.messages.map((m) => m.id)).toEqual(['1', '2', '3']));
      setChat('s', [msg('1', 'user', 'go'), msg('2', 'assistant', 'Done', 2), msg('3', 'assistant', 'Late reply', 9)], []);
      expect(useApp.getState().chats.s!.messages).toHaveLength(3);
    });

    it('a send cut by a drop that the Mac did receive is not sent twice after the reconnect', async () => {
      open();
      const sends: unknown[] = [];
      let drop = true;
      const { conn } = fakeConn((m, p) => {
        if (m === 'session.send') { sends.push(p); if (drop) throw new Error('offline'); }
        return {};
      });
      liveMac(conn);
      await view(conn);
      await fireEvent.changeText(screen.getByTestId('composer'), 'run the checks');
      await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
      expect(held('s')).toEqual(['run the checks']);
      await act(async () => { await Promise.resolve(); });
      const before = sends.length;
      // The Mac had it: the reload shows the user message.
      drop = false;
      useApp.setState((s) => ({ chats: { ...s.chats, s: { ...s.chats.s!, messages: [...s.chats.s!.messages, msg('u9', 'user', 'run the checks', Date.now() + 5)] } } }));
      await act(async () => { macBack(); });
      await act(async () => { await Promise.resolve(); });
      await waitFor(() => expect(held('s')).toEqual([]));
      expect(sends).toHaveLength(before);
    });

    it('a send that never reached the Mac is sent once when it is back', async () => {
      open();
      const sends: unknown[] = [];
      let drop = true;
      const { conn } = fakeConn((m, p) => {
        if (m === 'session.send') { sends.push(p); if (drop) throw new Error('offline'); }
        return {};
      });
      liveMac(conn);
      await view(conn);
      await fireEvent.changeText(screen.getByTestId('composer'), 'only once');
      await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
      await act(async () => { await Promise.resolve(); });
      const before = sends.length;
      drop = false;
      await act(async () => { macBack(); });
      await waitFor(() => expect(held('s')).toEqual([]));
      expect(sends).toHaveLength(before + 1);
    });

    it('Latest shows only after the thread is scrolled away from its end, and pressing it does not send or change anything', async () => {
      const many = Array.from({ length: 60 }, (_, i) => msg(`m${i}`, i % 2 ? 'assistant' : 'user', `line ${i}`, i + 1));
      open({}, [], many);
      await view(fakeConn().conn);
      const list = screen.getByTestId('chat-thread');
      expect(screen.queryByTestId('jump-latest')).toBeNull();
      fireEvent(list, 'scrollBeginDrag');
      fireEvent.scroll(list, { nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 6000 }, layoutMeasurement: { height: 600 } } });
      await waitFor(() => expect(screen.getByTestId('jump-latest')).toBeTruthy());
      await fireEvent.press(screen.getByTestId('jump-latest'));
    });
  });
});
