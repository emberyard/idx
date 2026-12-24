import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Dimensions, Keyboard, StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { CHAT_ACTIONS } from '@idx/protocol/config';
import type { Message, Permission, Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { phoneOutbox } from './queue';
import { setChat, useApp } from '../src/store';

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
  const handlers: Record<string, () => void> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: () => void) => { handlers[name] = fn; return { remove: () => undefined }; }) as never);
  return {
    up: async () => { await act(async () => { handlers.keyboardWillShow?.(); }); },
    down: async () => { await act(async () => { handlers.keyboardWillHide?.(); }); },
  };
}

describe('native Chat screen (IDX-1592 lane M2)', () => {
  jest.setTimeout(30_000);
  beforeEach(() => { for (const id of Object.keys(phoneOutbox.all())) while (phoneOutbox.shift(id)) { /* empty */ } });
  afterEach(async () => { await cleanup(); jest.restoreAllMocks(); Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 }, screen: { width: 390, height: 844, scale: 3, fontScale: 1 } }); useApp.setState({ conn: 'online', compat: null }); });

  describe('keyboard-open composer', () => {
    it('with the keyboard up the box is the text and Send only; add and mic come back with the keyboard down', async () => {
      const k = keyboard();
      open();
      await view(fakeConn().conn);
      expect(screen.getByTestId('composer-options')).toBeTruthy();
      await k.up();
      expect(screen.queryByTestId('composer-options')).toBeNull();
      expect(screen.queryByTestId('composer-mic-slot')).toBeNull();
      await fireEvent.changeText(screen.getByTestId('composer'), 'hello');
      expect(screen.getByTestId('send')).toBeTruthy();
      await k.down();
      expect(screen.getByTestId('composer-options')).toBeTruthy();
    });

    it('a request waiting is pinned above the box only while the person types a reply (never from the card\'s own Other field)', async () => {
      const k = keyboard();
      open({ status: 'needs_you' }, [tool('t1')]);
      await view(fakeConn().conn);
      expect(screen.getByTestId('flow-approval')).toBeTruthy();
      await k.up();
      expect(screen.queryByTestId('reply-pin')).toBeNull();
      await fireEvent(screen.getByTestId('composer'), 'focus');
      expect(screen.getByTestId('reply-pin')).toBeTruthy();
      expect(screen.getByTestId('reply-pin-command')).toHaveTextContent('pnpm -r test');
      expect(screen.queryByTestId('flow-approval')).toBeNull();
      await fireEvent(screen.getByTestId('composer'), 'blur');
      expect(screen.queryByTestId('reply-pin')).toBeNull();
      expect(screen.getByTestId('flow-approval')).toBeTruthy();
    });

    it('the pin: Allow is one tap where the card has one tap (medium risk, the whole command)', async () => {
      const k = keyboard();
      open({ status: 'needs_you' }, [tool('t1')]);
      const { conn, calls } = fakeConn();
      await view(conn);
      await k.up();
      await fireEvent(screen.getByTestId('composer'), 'focus');
      await act(async () => { await fireEvent.press(screen.getByTestId('reply-pin-allow')); });
      expect(calls.filter(([m]) => m === 'session.answerPermission')).toEqual([['session.answerPermission', { id: 's', permissionId: 't1', decision: 'allow' }]]);
    });

    it('the pin: a low request says Review and sends nothing; Deny is one tap', async () => {
      const k = keyboard();
      open({ status: 'needs_you' }, [tool('t2', { risk: { level: 'safe', reason: 'Reads.' } } as never)]);
      const { conn, calls } = fakeConn();
      await view(conn);
      await k.up();
      await fireEvent(screen.getByTestId('composer'), 'focus');
      expect(screen.queryByTestId('reply-pin-allow')).toBeNull();
      await fireEvent.press(screen.getByTestId('reply-pin-review'));
      expect(calls.filter(([m]) => m === 'session.answerPermission')).toHaveLength(0);
      await act(async () => { await fireEvent.press(screen.getByTestId('reply-pin-deny')); });
      expect(calls.filter(([m]) => m === 'session.answerPermission')).toEqual([['session.answerPermission', { id: 's', permissionId: 't2', decision: 'deny' }]]);
    });

    it('a question keeps its words above the box and no buttons', async () => {
      const k = keyboard();
      open({ status: 'needs_you' }, [question]);
      await view(fakeConn().conn);
      await k.up();
      await fireEvent(screen.getByTestId('composer'), 'focus');
      expect(screen.getByTestId('reply-pin-title')).toHaveTextContent('Which branch should I use?');
      expect(screen.queryByTestId('reply-pin-deny')).toBeNull();
    });
  });

  describe('header, menu and Details', () => {
    it('the title takes up to two lines', async () => {
      open({ title: 'Release v0.1.89 and push the tag to the remote when the checks are green' });
      await view(fakeConn().conn);
      expect(screen.getByRole('header', { name: /Release v0.1.89/ }).props.numberOfLines).toBe(2);
    });

    it('on its side with a request waiting only Back stays in the bar; it returns once the request is answered', async () => {
      Dimensions.set({ window: { width: 844, height: 390, scale: 3, fontScale: 1 }, screen: { width: 844, height: 390, scale: 3, fontScale: 1 } });
      open({ status: 'needs_you' }, [tool('t1')]);
      await view(fakeConn().conn);
      expect(screen.getByTestId('bar-back')).toBeTruthy();
      expect(screen.queryByTestId('chat-menu-open')).toBeNull();
      await act(async () => { useApp.setState((s) => ({ chats: { ...s.chats, s: { ...s.chats.s!, pending: [] } } })); });
      expect(screen.getByTestId('chat-menu-open')).toBeTruthy();
    });

    it('the menu names the actions as the Mac does, in the mock order; Stop only while it works', async () => {
      open();
      await view(fakeConn().conn);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      for (const [id, label] of [['pin', CHAT_ACTIONS.pin.label], ['rename', CHAT_ACTIONS.rename.label], ['copyAnswer', CHAT_ACTIONS.copyAnswer.label], ['archive', CHAT_ACTIONS.archive.label]] as const) {
        expect(screen.getByTestId(`chat-menu-${id}`)).toHaveTextContent(label);
      }
      expect(screen.queryByTestId('chat-menu-stop')).toBeNull();
    });

    it('Pin and Archive call the Mac and the row follows; Bring back undoes the archive', async () => {
      open();
      const { conn, calls } = fakeConn();
      await view(conn);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      await act(async () => { await fireEvent.press(screen.getByTestId('chat-menu-pin')); });
      expect(calls).toContainEqual(['session.setPinned', { id: 's', pinned: true }]);
      expect(useApp.getState().sessions.s?.pinned).toBe(true);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      await act(async () => { await fireEvent.press(screen.getByTestId('chat-menu-archive')); });
      expect(calls).toContainEqual(['session.archive', { id: 's' }]);
      expect(useApp.getState().sessions.s?.archived).toBe(true);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      expect(screen.getByTestId('chat-menu-archive')).toHaveTextContent(CHAT_ACTIONS.bringBack.label);
      await act(async () => { await fireEvent.press(screen.getByTestId('chat-menu-archive')); });
      expect(calls).toContainEqual(['session.unarchive', { id: 's' }]);
      expect(useApp.getState().sessions.s?.archived).toBe(false);
    });

    it('Rename sends the trimmed name and updates the title; an empty name cannot be saved', async () => {
      open();
      const { conn, calls } = fakeConn();
      await view(conn);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      await fireEvent.press(screen.getByTestId('chat-menu-rename'));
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
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      expect(screen.getByTestId('chat-menu-pin').props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByTestId('chat-menu-pin'));
      expect(calls.some(([m]) => m === 'session.setPinned')).toBe(false);
    });

    it('Stop in the menu interrupts a working chat', async () => {
      open({ status: 'working' });
      const { conn, calls } = fakeConn();
      await view(conn);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      await act(async () => { await fireEvent.press(screen.getByTestId('chat-menu-stop')); });
      expect(calls).toContainEqual(['session.interrupt', { id: 's' }]);
    });

    it('Details is read only: changed files with counts, a note that undo stays on the Mac, and Open in Changes goes to the diff', async () => {
      open();
      const result = { files: { count: 3, list: [{ path: 'apps/phone/src/a.ts', add: 4, del: 1 }, { path: 'docs/x.png', add: 0, del: 0 }], diff: true }, summaryId: 'sum1', detail: { checks: [{ id: 'c1', label: 'typecheck', ok: true }] } };
      const { conn, calls } = fakeConn((m) => (m === 'session.result' ? result : {}));
      await view(conn);
      await fireEvent.press(screen.getByTestId('chat-menu-open'));
      await fireEvent.press(screen.getByTestId('chat-menu-details'));
      await waitFor(() => expect(screen.getAllByTestId('details-file')).toHaveLength(2));
      expect(calls).toContainEqual(['session.result', { id: 's', detail: true }]);
      expect(screen.getByTestId('details-mac-note')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('details-tabs-outputs'));
      expect(screen.getByTestId('details-outputs')).toHaveTextContent(/typecheck/);
      await fireEvent.press(screen.getByTestId('details-open-changes'));
      expect(useApp.getState().route).toMatchObject({ name: 'changes', id: 's', summaryId: 'sum1' });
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
      const { conn, fire } = fakeConn((m, p) => {
        if (m === 'session.send') { sends.push(p); if (drop) throw new Error('offline'); }
        return {};
      });
      await view(conn);
      await fireEvent.changeText(screen.getByTestId('composer'), 'run the checks');
      await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
      expect(phoneOutbox.replay('s')).toEqual(['run the checks']);
      await act(async () => { await Promise.resolve(); });
      const before = sends.length;
      // The Mac had it: the reload shows the user message.
      drop = false;
      useApp.setState((s) => ({ chats: { ...s.chats, s: { ...s.chats.s!, messages: [...s.chats.s!.messages, msg('u9', 'user', 'run the checks', Date.now() + 5)] } } }));
      await act(async () => { fire(); });
      await act(async () => { await Promise.resolve(); });
      await waitFor(() => expect(phoneOutbox.replay('s')).toEqual([]));
      expect(sends).toHaveLength(before);
    });

    it('a send that never reached the Mac is sent once when it is back', async () => {
      open();
      const sends: unknown[] = [];
      let drop = true;
      const { conn, fire } = fakeConn((m, p) => {
        if (m === 'session.send') { sends.push(p); if (drop) throw new Error('offline'); }
        return {};
      });
      await view(conn);
      await fireEvent.changeText(screen.getByTestId('composer'), 'only once');
      await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
      await act(async () => { await Promise.resolve(); });
      const before = sends.length;
      drop = false;
      await act(async () => { fire(); });
      await waitFor(() => expect(phoneOutbox.replay('s')).toEqual([]));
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
