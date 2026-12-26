import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Permission, Project, Session } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { APPROVAL_TEST_IDS } from '@idx/phone-core';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { openOutbox, sendQueue } from './outbox';
import { ChatScreen } from './screens/Chat';
import { Home } from './screens/Home';
import { PermissionCard } from './parts/PermissionCard';
import { answerUnsent, resetPendingAllows } from './parts/Approve';
import { NO_SAFETY, usePhone } from './store';
import { usePrs } from './ship';

/** Ticket 1818: logic bugs from the phone web audit (W-01, W-03, W-04, W-05, W-06, W-09). */
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = { id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Chat', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;

const question = (extra: Record<string, unknown> = {}) => ({ id: 'q1', sessionId: 's1', ts: 1, tool: 'AskUserQuestion', isQuestion: true, allowAlways: false, input: { questions: [{ question: 'Which cache?', multiSelect: false, options: [{ label: 'In memory' }, { label: 'Redis' }] }] }, ...extra }) as unknown as Permission;

const baseState = { projects: [project], sessions: { s1: session }, attention: [], snoozes: [], profiles: [], safety: NO_SAFETY, results: {}, waiting: {} };
const wrap = (call: unknown, ui: React.ReactNode) => <ConnContext.Provider value={{ call } as unknown as Connection}>{ui}</ConnContext.Provider>;

beforeEach(() => { resetPendingAllows(); });
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  openOutbox();
  usePrs.setState({ byChat: {}, fixSentAt: {} });
  usePhone.setState({ conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, waiting: {}, catchUp: [], catchUpLoaded: false });
});

describe('W-04 question card: typed answer is never dropped', () => {
  it('sends the typed text when an option was tapped first, and the option when it was tapped last', async () => {
    const call = vi.fn(async () => ({}));
    usePhone.setState({ conn: 'online', ...baseState });
    render(wrap(call, <PermissionCard p={question()} sessionId="s1" />));
    fireEvent.click(screen.getByText('Redis'));
    fireEvent.change(screen.getByLabelText(PHONE_REMOTE.app.otherAnswer), { target: { value: 'Memcached' } });
    fireEvent.click(screen.getByText(PHONE_WORDS.buttons.sendAnswer));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]).toEqual(['session.answerPermission', expect.objectContaining({ answers: { 'Which cache?': 'Memcached' } })]);
    // Then the other way round: the option, picked last, is what is shown and what is sent.
    cleanup();
    call.mockClear();
    render(wrap(call, <PermissionCard p={question()} sessionId="s1" />));
    fireEvent.change(screen.getByLabelText(PHONE_REMOTE.app.otherAnswer), { target: { value: 'Memcached' } });
    fireEvent.click(screen.getByText('Redis'));
    expect((screen.getByLabelText(PHONE_REMOTE.app.otherAnswer) as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByText(PHONE_WORDS.buttons.sendAnswer));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]).toEqual(['session.answerPermission', expect.objectContaining({ answers: { 'Which cache?': 'Redis' } })]);
  });
});

describe('W-05 permission card hook order', () => {
  it('survives a request that changes from a tool to a question while mounted', () => {
    const tool = { id: 't1', sessionId: 's1', ts: 1, tool: 'Bash', title: 'Run', input: { command: 'ls' }, description: 'ls', isQuestion: false, allowAlways: true } as unknown as Permission;
    usePhone.setState({ conn: 'online', ...baseState });
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = render(wrap(vi.fn(), <PermissionCard p={tool} sessionId="s1" />));
    expect(() => view.rerender(wrap(vi.fn(), <PermissionCard p={question({ id: 't1' })} sessionId="s1" />))).not.toThrow();
    expect(screen.getByText('Redis')).toBeTruthy();
    expect(() => view.rerender(wrap(vi.fn(), <PermissionCard p={tool} sessionId="s1" />))).not.toThrow();
    err.mockRestore();
  });
});

describe('W-06 Deny on the Allowing undo row', () => {
  it('a Deny that did not reach the Mac is kept as unsent, never lost silently', async () => {
    const tool = { id: 'perm9', sessionId: 's1', ts: 1, tool: 'Bash', title: 'Run', input: { command: 'ls' }, description: 'ls', risk: { level: 'safe', reason: 'x' }, isQuestion: false, allowAlways: true } as unknown as Permission;
    const call = vi.fn(async (): Promise<unknown> => { throw new Error('connection reset'); });
    usePhone.setState({ conn: 'online', ...baseState, chats: { s1: { messages: [], pending: [tool], streaming: {}, loaded: true } } as never, waiting: { s1: tool } });
    render(wrap(call, <PermissionCard p={tool} sessionId="s1" />));
    fireEvent.click(screen.getByTestId('allow'));
    fireEvent.click(within(await screen.findByTestId('pending-allows')).getByTestId(APPROVAL_TEST_IDS.deny));
    await waitFor(() => expect(answerUnsent('perm9')?.decision).toBe('deny'));
  });
});

describe('W-09 Done line while the result loads', () => {
  const now = Date.now();
  const seed = (loaded: boolean, catchUp: unknown[] = []) => usePhone.setState({ conn: 'online', ...baseState, sessions: { s1: { ...session, status: 'idle', lastEventAt: now - 60_000 } as Session }, attention: [{ sessionId: 's1', projectId: 'p1', kind: 'done', since: now - 60_000 } as never], catchUp: catchUp as never, catchUpLoaded: loaded, loadedAt: now, fromCache: false });
  const lineOf = () => screen.getByTestId('done-row').textContent ?? '';
  it('says loading until the Mac answered, then the no-message line only for a real empty result', () => {
    const call = vi.fn(async () => []);
    seed(false);
    render(wrap(call, <Home />));
    expect(lineOf()).not.toContain(PHONE_WEB.copy.noMessage);
    expect(lineOf()).toContain(PHONE_WEB.copy.resultLoading);
    cleanup();
    // Loaded, and this chat has no result in the list (finished before the last Clear): nothing is claimed.
    seed(true, []);
    render(wrap(call, <Home />));
    expect(lineOf()).not.toContain(PHONE_WEB.copy.noMessage);
    expect(lineOf()).not.toContain(PHONE_WEB.copy.resultLoading);
    cleanup();
    seed(true, [{ sessionId: 's1', projectId: 'p1', replyId: 'r', summaryId: 'x', spokenSummary: null, finishedAt: now - 60_000, outcome: 'done', files: { count: 0, add: 0, del: 0, list: [], diff: false }, workedMs: null, steps: null }]);
    render(wrap(call, <Home />));
    expect(lineOf()).toContain(PHONE_WEB.copy.noMessage);
  });
});

describe('W-01 / W-03 chat sends', () => {
  const seedChat = (extra: Partial<Session> = {}, messages: unknown[] = []) => usePhone.setState({ conn: 'online', ...baseState, sessions: { s1: { ...session, ...extra } }, chats: { s1: { messages: messages as never, pending: [], streaming: {}, loaded: true } } });

  it('a queued message the Mac refuses leaves the queue, is kept with Retry, and the next one still goes', async () => {

    const sent: string[] = [];
    const call = vi.fn(async (method: string, params?: { input?: { text?: string } }) => {
      if (method === 'session.send') {
        sent.push(params?.input?.text ?? '');
        if (params?.input?.text === 'bad') throw new Error('text rejected by the schema');
        return {};
      }
      if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
      return null;
    });
    usePhone.setState({ conn: 'offline' });
    sendQueue.add('s1', { text: 'bad' });
    sendQueue.add('s1', { text: 'good' });
    seedChat();
    render(wrap(call, <ChatScreen id="s1" />));
    await waitFor(() => expect(sent).toEqual(['bad', 'good'])).catch((e) => { console.log('DBG', JSON.stringify(sendQueue.items()), document.body.textContent?.slice(0, 400)); throw e; });
    await waitFor(() => expect(sendQueue.items().filter((m) => m.state === 'queued')).toEqual([]));
    expect(screen.getByTestId('send-retry')).toBeTruthy();
    // Never twice: nothing else was sent on its own.
    expect(sent).toEqual(['bad', 'good']);
  });

  it('Retry and Ask agent to fix are busy while sending, send once, and Retry sends the text without pictures', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const call = vi.fn(async (method: string) => {
      if (method === 'session.send') { await gate; return {}; }
      if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
      return null;
    });
    seedChat({ status: 'error' }, [{ id: 'm1', sessionId: 's1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'build it' }, { type: 'image', path: '/Users/x/pic.png' }] }]);
    render(wrap(call, <ChatScreen id="s1" />));
    const retry = screen.getByTestId('error-retry');
    fireEvent.click(retry);
    fireEvent.click(retry);
    fireEvent.click(screen.getByTestId('error-ask-fix'));
    const sends = () => call.mock.calls.filter(([m]) => m === 'session.send');
    expect(sends()).toHaveLength(1);
    expect(sends()[0]).toEqual(['session.send', { id: 's1', input: { text: 'build it', clientId: expect.any(String) } }]);
    expect((screen.getByTestId('error-retry') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { release(); });
  });
});
