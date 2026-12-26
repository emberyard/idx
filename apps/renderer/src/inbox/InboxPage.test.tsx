import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS, WORDS } from '#config';
import { HOME_PAGE } from '@idx/protocol/config-home';
import type { ChatResult } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { createActions } from '../store/actions';
import { InboxPage } from './InboxPage';

/** IDX-1163 lane B: the Inbox page (Needs you, Working, Done today) from one store. */

const NOW = Date.now();
const MIN = 60_000;
const P = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', quick: false }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', path: '/code/site', quick: false }) };
const arm = () => new Promise((r) => setTimeout(r, APPROVALS.armMs + 60));

const waiting = (id: string, minutesAgo: number, o: Partial<ReturnType<typeof makeSession>> = {}) => makeSession({ id, projectId: 'p1', title: `Chat ${id}`, status: 'needs_you', lastActivityAt: NOW - minutesAgo * MIN, createdAt: NOW - (minutesAgo + 30) * MIN, ...o });
const ask = (id: string, minutesAgo: number, o = {}) => makePermission({
  id: `perm-${id}`, sessionId: id, ts: NOW - minutesAgo * MIN,
  judgeCwd: '/code/idx', judgeHome: '/home/person',
  risk: { level: 'caution', reason: 'Runs a script from the project' },
  input: { command: 'pnpm test' },
  ...o,
});
const item = (id: string, minutesAgo: number, kind: 'permission' | 'question' | 'error' | 'done' = 'permission') => makeAttention({ sessionId: id, projectId: 'p1', kind, since: NOW - minutesAgo * MIN });
const result = (sessionId: string, o: Partial<ChatResult> = {}): ChatResult => ({
  sessionId, projectId: 'p1', replyId: 'r1', summaryId: `sum-${sessionId}`, spokenSummary: 'Renamed the button. Then checked it.', finishedAt: NOW - 5 * MIN, outcome: 'done',
  files: { count: 3, add: 12, del: 2, list: [], diff: true }, workedMs: 60_000, steps: 4, ...o,
} as ChatResult);

function seed(extra: { chatAgents?: Record<string, unknown[]>; sessions?: ReturnType<typeof makeSession>[]; permissions?: ReturnType<typeof makePermission>[]; attention?: ReturnType<typeof makeAttention>[]; results?: ChatResult[]; handlers?: Parameters<typeof createFakeHost>[0] } = {}) {
  const sessions = extra.sessions ?? [];
  const perms: Record<string, ReturnType<typeof makePermission>[]> = {};
  for (const p of extra.permissions ?? []) (perms[p.sessionId] ??= []).push(p);
  const client = createFakeHost({ 'session.results': () => extra.results ?? [], ...extra.handlers });
  const view = renderWithIdx(<InboxPage />, {
    client,
    state: { connection: 'open', projects: P, windowProjectIds: ['p1', 'p2'], sessions: Object.fromEntries(sessions.map((s) => [s.id, s])), permissions: perms, attention: extra.attention ?? [], view: 'home', ...(extra.chatAgents ? { chatAgents: extra.chatAgents as never } : {}) },
  });
  return view;
}

afterEach(() => { vi.useRealTimers(); });

const rowOf = (id: string): HTMLElement => screen.getAllByTestId('home-needs-row').find((r) => r.getAttribute('data-session') === id)!;

describe('IDX-1478: every running agent across projects in one place', () => {
  it('a lead chat in another project whose turn ended lists its running agents under Working, in plain words; a waiting chat stays only in Needs you', async () => {
    const lane = (pid: number, o: Record<string, unknown> = {}) => ({ sessionId: 'lead', pid, startedAt: NOW - 25 * MIN, alive: true, kind: 'agent', program: 'claude', name: `Fix lane ${pid}`, statusLine: 'tests running', statusAt: NOW - MIN, statusPath: `/l/${pid}/STATUS.log`, ...o });
    seed({
      sessions: [makeSession({ id: 'lead', projectId: 'p2', title: 'Lead', status: 'done', lastActivityAt: NOW - 20 * MIN }), waiting('w1', 3)],
      permissions: [ask('w1', 3, { tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which port?', header: 'Port', multiSelect: false, options: [{ label: '3000', description: '' }] }] } })],
      chatAgents: { lead: [lane(11), lane(12, { alive: false, endedAt: NOW - MIN })] },
    });
    const col = screen.getByTestId('inbox-col-working');
    const row = within(col).getAllByTestId('inbox-working-row').find((r) => r.getAttribute('data-session') === 'lead')!;
    expect(row).toBeTruthy();
    // ticket 2035: the row is its name and its time; the program it runs is the title's hover text.
    expect(within(row).getByTestId('row-chat')).toHaveTextContent('Lead');
    expect(row).not.toHaveTextContent('Fix lane 12');
    // Idle versus waiting on you read differently: the waiting chat is in Needs you, never in Working.
    expect(within(col).queryAllByTestId('inbox-working-row').map((r) => r.getAttribute('data-session'))).not.toContain('w1');
    expect(within(screen.getByTestId('inbox-col-needs')).getAllByTestId('home-needs-row').map((r) => r.getAttribute('data-session'))).toContain('w1');
  });
});

describe('the Inbox page (IDX-1163)', () => {
  it('has its root testids, keeps data-home-page, and with nothing to decide says so once', async () => {
    seed({ sessions: [makeSession({ id: 'i', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN })] });
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('data-home-page');
    expect(screen.getByRole('heading', { name: HOME_PAGE.copy.title })).toBeInTheDocument();
    expect(await screen.findByTestId('inbox-calm')).toHaveTextContent(WORDS.inbox.nothing);
    expect(screen.getByTestId('home-link-working')).toHaveTextContent('Working1');
    // ticket 1899, 2035: a group with nothing in it is left out.
    expect(screen.queryByTestId('home-head-needs')).toBeNull();
    expect(screen.queryByTestId('inbox-col-done')).toBeNull();
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('Nothing needs you · 1 working · 0 done today');
  });


  it('Needs you lists every waiting chat, the longest wait first, never capped; the count line says the same number', () => {
    const sessions = Array.from({ length: 25 }, (_, i) => waiting(`w${i}`, 100 - i));
    seed({ sessions, permissions: sessions.map((s, i) => ask(s.id, 100 - i)), attention: sessions.map((s, i) => item(s.id, 100 - i)) });
    const rows = screen.getAllByTestId('home-needs-row');
    expect(rows).toHaveLength(25);
    expect(rows.map((r) => r.getAttribute('data-session'))).toEqual(sessions.map((s) => s.id));
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('25 need you');
  });

  it('a row shows the risk word with a shape, where, the whole command, and Deny sits left of Allow', () => {
    const s = waiting('a', 5);
    seed({ sessions: [s], permissions: [ask('a', 5, { risk: { level: 'safe', reason: 'Reads files inside the project' }, input: { command: 'ls -la src' } })], attention: [item('a', 5)] });
    const row = screen.getByTestId('home-needs-row');
    expect(within(row).getByTestId('approval-risk')).toHaveTextContent('Low risk');
    expect(row).toHaveAttribute('data-kind', 'tool');
    expect(within(row).getByTestId('home-ask').textContent).toBe('ls -la src');
    expect(row).toHaveTextContent('Chat a');
    expect(row).toHaveTextContent('idx');
    const deny = within(row).getByTestId('approval-deny');
    const allow = within(row).getByTestId('approval-allow');
    expect(deny.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('pnpm test follows the host level: caution is Allow, serious is Review, and the host level is never lowered', () => {
    seed({
      sessions: [waiting('a', 5), waiting('b', 4)],
      permissions: [
        ask('a', 5, { risk: { level: 'caution', reason: 'Runs a script from package.json' }, input: { command: 'pnpm test' } }),
        ask('b', 4, { risk: { level: 'serious', reason: 'The Mac marked this serious' }, input: { command: 'pnpm test' } }),
      ],
      attention: [item('a', 5), item('b', 4)],
    });
    const [a, b] = ['a', 'b'].map(rowOf);
    expect(screen.getAllByTestId('home-needs-row').map((r) => r.getAttribute('data-session'))).toEqual(['a', 'b']);
    expect(within(a!).getByTestId('approval-allow')).toHaveTextContent('Allow…');
    expect(within(a!).getByTestId('approval-risk')).toHaveTextContent('Medium risk');
    expect(within(b!).getByTestId('home-answer')).toHaveTextContent('Review');
    expect(within(b!).queryByTestId('approval-allow')).toBeNull();
    expect(within(b!).getByTestId('approval-risk')).toHaveTextContent('High risk');
  });

  it('High risk shows Review in the Allow slot, not Allow; a Bypass-held request counts as High', () => {
    seed({
      sessions: [waiting('a', 5), waiting('b', 4)],
      permissions: [ask('a', 5, { risk: { level: 'serious', reason: 'Deletes files' } }), ask('b', 4, { risk: { level: 'safe', reason: 'x' }, held: { reason: 'it publishes', label: 'Publish', key: 'publish' } })],
      attention: [item('a', 5), item('b', 4)],
    });
    for (const row of [rowOf('a'), rowOf('b')]) {
      expect(within(row).getByTestId('home-answer')).toHaveTextContent('Review');
      expect(within(row).getByTestId('approval-deny')).toBeInTheDocument();
      expect(within(row).queryByTestId('approval-allow')).toBeNull();
      expect(within(row).getByTestId('approval-risk')).toHaveTextContent('High risk');
    }
  });

  it('a waiting chat whose request is not loaded says it is loading, fetches it with one message, and never shows Allow before it is there', async () => {
    const s = waiting('a', 5);
    const fetched = vi.fn(() => ({ messages: [], pendingPermissions: [ask('a', 5)] }));
    seed({ sessions: [s], attention: [item('a', 5)], handlers: { 'session.messages': fetched } });
    // In the count and in the page at once, before the request arrives.
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('1 needs you');
    const row = screen.getByTestId('home-needs-row');
    expect(row).toHaveAttribute('data-kind', 'loading');
    expect(within(row).queryByTestId('approval-allow')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('home-needs-row')).toHaveAttribute('data-kind', 'tool'));
    expect(fetched).toHaveBeenCalledWith({ sessionId: 'a', limit: 1 });
    expect(within(screen.getByTestId('home-needs-row')).getByTestId('approval-allow')).toBeInTheDocument();
  });

  it('Medium needs two presses; High only opens its request, never an Allow; the way back sends nothing', async () => {
    const answered = vi.fn(() => ({}));
    const { user, store } = seed({
      sessions: [waiting('a', 5), waiting('b', 4), waiting('c', 3)],
      permissions: [ask('a', 5), ask('b', 4, { risk: { level: 'serious', reason: 'Deletes' } }), ask('c', 3, { risk: { level: 'safe', reason: 'x' } })],
      attention: [item('a', 5), item('b', 4), item('c', 3)], handlers: { 'session.answerPermission': answered as never },
    });
    await arm();
    const [a, b, c] = ['a', 'b', 'c'].map(rowOf);
    await user.click(within(a!).getByTestId('approval-allow'));
    expect(within(a!).getByTestId('approval-not-now')).toBeInTheDocument();
    expect(answered).not.toHaveBeenCalled();
    await user.click(within(c!).getByTestId('approval-allow'));
    await user.click(within(c!).getByTestId('approval-undo'));
    expect(answered).not.toHaveBeenCalled();
    await user.click(within(b!).getByTestId('home-answer'));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
    expect(answered).not.toHaveBeenCalled();
  });

  it('never says "Nothing needs you" while a chat waits on an error or a question with no request; a dismissed error is gone; several requests are one chat headed by the first asked', () => {
    seed({ sessions: [waiting('e', 9, { status: 'error' }), waiting('q', 5)], attention: [item('e', 9, 'error'), item('q', 5, 'question')] });
    expect(screen.queryByTestId('inbox-calm')).toBeNull();
    expect(screen.getAllByTestId('home-needs-row')).toHaveLength(2);
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('2 need you, 1 failed');
    expect(screen.queryByTestId('inbox-col-failed')).toBeNull();
    expect(screen.getByTestId('inbox-col-needs')).toHaveTextContent('Failed');
  });
  it('a dismissed error leaves the page', async () => {
    seed({ sessions: [waiting('q', 5, { status: 'idle' }), makeSession({ id: 'e', projectId: 'p1', status: 'error' })], attention: [] });
    expect(await screen.findByTestId('inbox-calm')).toBeInTheDocument();
  });
  it('a chat with several requests is one row, headed by the one asked first (the one its chat shows), with the rest counted', () => {
    seed({ sessions: [waiting('q', 5)], permissions: [ask('q', 9, { id: 'old', input: { command: 'old ask' } }), ask('q', 1, { id: 'new', input: { command: 'new ask' } })], attention: [item('q', 9)] });
    expect(screen.getAllByTestId('home-needs-row')).toHaveLength(1);
    expect(screen.getByTestId('home-ask')).toHaveTextContent('old ask');
    expect(screen.getByTestId('home-needs-row')).toHaveTextContent('+1 more in this chat');
    // Two requests are not one line: they are answered in the chat.
    expect(screen.queryByTestId('approval-allow')).toBeNull();
  });

  describe('rows that move under the pointer', () => {
    const leave = (store: ReturnType<typeof seed>['store'], id: string) => act(() => {
      store.setState((st) => ({ permissions: { ...st.permissions, [id]: [] }, attention: st.attention.filter((x) => x.sessionId !== id), sessions: { ...st.sessions, [id]: { ...st.sessions[id]!, status: 'working' } } }));
    });
    const setup = async () => {
      const answered = vi.fn(() => ({}));
      const r = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5), ask('b', 3)], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never } });
      await arm();
      return { ...r, answered };
    };
    it('(a) a click aimed at the old row, inside the arming window, answers nothing; the moved row is visibly off', async () => {
      const { user, store } = await setup();
      const oldAllow = within(rowOf('a')).getByTestId('approval-allow');
      leave(store, 'a'); // it left without an answer from here: no ghost, row b moves up under the pointer
      const row = screen.getByTestId('home-needs-row');
      expect(row).toHaveAttribute('data-session', 'b');
      expect(row).toHaveAttribute('data-disarmed');
      await user.click(within(row).getByTestId('approval-allow'));
      expect(within(row).queryByTestId('approval-not-now')).toBeNull();
      expect(oldAllow.isConnected).toBe(false);
    });
    it('(b) after the window the same click works', async () => {
      const { user, store } = await setup();
      leave(store, 'a');
      await arm();
      const row = screen.getByTestId('home-needs-row');
      expect(row).not.toHaveAttribute('data-disarmed');
      await user.click(within(row).getByTestId('approval-allow'));
      expect(within(row).getByTestId('approval-not-now')).toBeInTheDocument();
    });
    it('(c) the answer key is off inside the window and works after it', async () => {
      const { store } = await setup();
      const key = (k: string) => act(() => { fireEvent.keyDown(window, { key: k }); });
      key('j');
      leave(store, 'a'); // it now sits under Working, so the walk order changed too
      key('j');
      key('a');
      expect(screen.queryByTestId('approval-not-now')).toBeNull();
      await arm();
      key('a');
      expect(screen.getByTestId('approval-not-now')).toBeInTheDocument();
    });
    it('ticket 1880: a newer request takes the row of the same chat: a click just after answers nothing', async () => {
      const { user, store, answered } = await setup();
      act(() => { store.setState((s) => ({ permissions: { ...s.permissions, a: [ask('a', 0, { id: 'perm-newer', input: { command: 'pnpm build' } })] } })); });
      const row = rowOf('a');
      expect(within(row).getByTestId('home-ask')).toHaveTextContent('pnpm build');
      await user.click(within(row).getByTestId('approval-deny'));
      await user.click(within(row).getByTestId('approval-allow'));
      expect(within(row).queryByTestId('approval-not-now')).toBeNull();
      expect(answered).not.toHaveBeenCalled();
      await arm();
      await user.click(within(row).getByTestId('approval-deny'));
      await waitFor(() => expect(answered).toHaveBeenCalledTimes(1));
      expect(answered.mock.calls[0]).toEqual([expect.objectContaining({ permissionId: 'perm-newer', decision: 'deny' })]);
    });
    it('picking a row with a key never puts focus on an answer button', async () => {
      await setup();
      act(() => { fireEvent.keyDown(window, { key: 'j' }); });
      expect(screen.getAllByTestId('home-needs-row')[0]).toHaveAttribute('data-active');
      expect(document.activeElement?.closest('[data-row-answers]') ?? null).toBeNull();
    });
  });

  it('at most four request fetches are in flight at once', async () => {
    const sessions = Array.from({ length: 9 }, (_, i) => waiting(`w${i}`, 50 - i));
    let live = 0; let peak = 0;
    const handler = () => new Promise<{ messages: never[]; pendingPermissions: never[] }>((resolve) => { live++; peak = Math.max(peak, live); setTimeout(() => { live--; resolve({ messages: [], pendingPermissions: [] }); }, 20); });
    seed({ sessions, attention: sessions.map((s, i) => item(s.id, 50 - i)), handlers: { 'session.messages': handler } });
    await waitFor(() => expect(screen.getAllByTestId('home-needs-row').every((r) => r.getAttribute('data-kind') === 'terminal')).toBe(true));
    expect(peak).toBe(HOME_PAGE.requestFetchMax);
  });

  it('a question says what it asks with no Allow or Deny; Answer opens its chat', async () => {
    const q = makePermission({ id: 'pq', sessionId: 'a', tool: 'AskUserQuestion', isQuestion: true, ts: NOW - 3 * MIN, input: { questions: [{ question: 'Which port?', header: 'Port', multiSelect: false, options: [{ label: '3000', description: 'Default' }, { label: '8080', description: 'Alt' }] }] } });
    const { user, store } = seed({ sessions: [waiting('a', 3)], permissions: [q], attention: [item('a', 3, 'question')] });
    const row = screen.getByTestId('home-needs-row');
    expect(row).toHaveAttribute('data-kind', 'question');
    expect(within(row).getByTestId('row-kind')).toHaveTextContent('Question');
    expect(within(row).getByTestId('home-ask')).toHaveTextContent('Which port?');
    expect(within(row).queryByTestId('approval-deny')).toBeNull();
    expect(within(row).queryByTestId('approval-allow')).toBeNull();
    await user.click(within(row).getByTestId('home-answer'));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
  });

  it('IDX-1627: a failed background job that needs you says it in one calm line with Tell the agent, View log and Dismiss (not only Open chat)', async () => {
    const { user, store, client } = seed({
      sessions: [waiting('a', 9, { status: 'idle' })],
      attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'error', since: NOW - 9 * MIN, summary: 'pull2 failed and the agent is not working on it.', jobId: 'job-1', jobName: 'pull2' })],
      handlers: { 'session.jobTail': (() => ({ lines: ['FAIL src/a.test.ts'], cpu: null })) as never, 'attention.dismiss': (() => undefined) as never },
    });
    const row = screen.getAllByTestId('home-needs-row').find((r) => r.getAttribute('data-kind') === 'error')!;
    expect(within(row).getByTestId('row-kind')).toHaveTextContent(WORDS.inbox.taskFailed);
    expect(within(row).getByTestId('home-ask')).toHaveTextContent('pull2 failed and the agent is not working on it.');
    expect(within(row).getByTestId('job-tell')).toHaveTextContent('Tell the agent');
    await user.click(within(row).getByTestId('job-tell'));
    await waitFor(() => expect(store.getState().composerInsert?.text).toMatch(/pull2[\s\S]*FAIL src\/a\.test\.ts/));
    expect(client.calls.find((c) => c.method === 'session.send')).toBeUndefined();
    await user.click(within(row).getByRole('button', { name: HOME_PAGE.copy.menu }));
    expect(screen.getByRole('menuitem', { name: /View log/ })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /^Dismiss/ }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'attention.dismiss')?.params).toEqual({ sessionId: 'a' }));
  });

  it('a failure says Failed and why; a terminal prompt says where it waits; a plan opens the chat', async () => {
    const plan = makePermission({ id: 'pp', sessionId: 'c', tool: 'ExitPlanMode', ts: NOW - MIN, input: { plan: 'Step one\nStep two' } });
    const { user, store } = seed({
      sessions: [waiting('a', 9, { status: 'error', lastError: 'The CLI exited with code 1' }), waiting('b', 7, { lastEventAt: NOW - 7 * MIN }), waiting('c', 1)],
      permissions: [plan], attention: [item('a', 9, 'error')],
    });
    const kindOf = (kind: string) => screen.getAllByTestId('home-needs-row').find((r) => r.getAttribute('data-kind') === kind)!;
    expect(screen.getAllByTestId('home-needs-row').map((r) => r.getAttribute('data-kind'))).toEqual(['error', 'terminal', 'plan']);
    expect(within(kindOf('error')).getByTestId('row-kind')).toHaveTextContent('Failed');
    expect(within(kindOf('error')).getByTestId('home-ask')).toHaveTextContent('The CLI exited with code 1');
    expect(within(kindOf('terminal')).getByTestId('row-kind')).toHaveTextContent(WORDS.inbox.terminal);
    expect(within(kindOf('plan')).getByTestId('row-kind')).toHaveTextContent('Plan');
    await user.click(within(kindOf('plan')).getByTestId('home-answer'));
    expect(store.getState().view).toBe('chat');
  });

  it('answering: Allow sends the answer; the row then keeps its height and says Allowed, and leaves after the linger', async () => {
    const answered = vi.fn(() => ({}));
    const safe = { risk: { level: 'safe' as const, reason: 'Reads files' } };
    const { user, store } = seed({ sessions: [waiting('a', 5), waiting('b', 2)], permissions: [ask('a', 5, safe), ask('b', 2, safe)], attention: [item('a', 5), item('b', 2)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    const first = rowOf('a');
    await user.click(within(first).getByTestId('approval-allow'));
    // Low risk: the answer is held for the undo window; Send now sends at once.
    expect(answered).not.toHaveBeenCalled();
    await user.click(within(first).getByTestId('approval-send-now'));
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a', permissionId: 'perm-a', decision: 'allow' }));
    // The host took it: the request and the item are gone.
    act(() => { store.setState((s) => ({ permissions: { ...s.permissions, a: [] }, attention: s.attention.filter((x) => x.sessionId !== 'a'), sessions: { ...s.sessions, a: { ...s.sessions.a!, status: 'working' } } })); });
    const ghost = await screen.findByTestId('inbox-row-answered');
    expect(ghost).toHaveTextContent('Allowed');
    expect(ghost).toHaveTextContent('Chat a');
    expect(ghost).toHaveAttribute('data-session', 'a');
    expect(screen.getAllByTestId('home-needs-row')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByTestId('inbox-row-answered')).toBeNull(), { timeout: HOME_PAGE.answeredLingerMs * 2 + 1500 });
  }, 15000);

  it('rows hold their place while the pointer is on the page; a new older wait joins at the end', () => {
    const { store } = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5), ask('b', 3)], attention: [item('a', 5), item('b', 3)] });
    act(() => { screen.getByTestId('inbox-columns').dispatchEvent(new Event('pointerenter')); });
    act(() => {
      store.setState((s) => ({
        sessions: { ...s.sessions, z: waiting('z', 60) }, permissions: { ...s.permissions, z: [ask('z', 60)] }, attention: [...s.attention, item('z', 60)],
      }));
    });
    expect(screen.getAllByTestId('home-needs-row').map((r) => r.getAttribute('data-session'))).toEqual(['a', 'b', 'z']);
  });

  it('keyboard: J and K move between rows across groups, Enter opens the chat, A allows and D denies the picked row', async () => {
    const answered = vi.fn(() => ({}));
    const { store } = seed({
      sessions: [waiting('a', 5), waiting('b', 3), makeSession({ id: 'w1', projectId: 'p1', title: 'Busy', status: 'working' })],
      permissions: [ask('a', 5, { risk: { level: 'safe', reason: 'x' } }), ask('b', 3, { risk: { level: 'safe', reason: 'x' } })], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never },
    });
    await arm();
    const key = (k: string) => act(() => { fireEvent.keyDown(window, { key: k }); });
    key('d');
    expect(answered).not.toHaveBeenCalled(); // no key answers until a row is picked
    key('j');
    expect(screen.getAllByTestId('home-needs-row')[0]).toHaveAttribute('data-active');
    key('j');
    expect(screen.getAllByTestId('home-needs-row')[1]).toHaveAttribute('data-active');
    key('j');
    expect(screen.getByTestId('inbox-working-row')).toHaveAttribute('data-active');
    key('k');
    key('a');
    // Low risk: A starts the short wait; nothing is sent yet.
    expect(answered).not.toHaveBeenCalled();
    fireEvent.click(within(rowOf('b')).getByTestId('approval-send-now'), { detail: 1 });
    await waitFor(() => expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'b', decision: 'allow' })));
    key('k');
    key('d');
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a', decision: 'deny' }));
    key('Enter');
    await waitFor(() => expect(store.getState().view).toBe('chat'));
  });

  it('a allows the focused row and d denies it; a long run is a line under Finished today', async () => {
    const answered = vi.fn(() => ({}));
    const long = result('long', { workedMs: 11 * 60_000, spokenSummary: 'A long edit.', finishedAt: NOW - 2 * MIN });
    // Low risk holds the answer for undo, and Deny stays on the row, so a then d is one card.
    const safe = { risk: { level: 'safe' as const, reason: 'Reads files' } };
    seed({
      sessions: [waiting('a', 5), makeSession({ id: 'long', projectId: 'p1', title: 'Long' })],
      permissions: [ask('a', 5, safe)],
      attention: [item('a', 5)],
      results: [long],
      handlers: { 'session.answerPermission': answered as never },
    });
    await arm();
    const key = (k: string) => act(() => { fireEvent.keyDown(window, { key: k }); });
    key('j');
    key('a');
    expect(answered).not.toHaveBeenCalled();
    expect(within(rowOf('a')).getByTestId('approval-undo')).toBeInTheDocument();
    key('d');
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a', decision: 'deny' }));
    // ticket 2035: the day's results already looked at stand behind a word.
    fireEvent.click(await screen.findByTestId('home-link-reviewed'));
    await waitFor(() => expect(screen.getByTestId('inbox-done-row')).toHaveAttribute('data-session', 'long'));
    expect(screen.getByTestId('inbox-done-row')).toHaveTextContent('A long edit.');
    expect(screen.queryByTestId('inbox-extra')).toBeNull();
  });

  it('keys do nothing while typing in a field', async () => {
    const answered = vi.fn(() => ({}));
    seed({ sessions: [waiting('a', 5)], permissions: [ask('a', 5)], attention: [item('a', 5)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    act(() => { fireEvent.keyDown(window, { key: 'j' }); });
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();
    act(() => { fireEvent.keyDown(field, { key: 'd' }); });
    expect(answered).not.toHaveBeenCalled();
    field.remove();
  });

  it('one column at every width: Needs you, To review, Working in that order', async () => {
    const ro = installResizeObserver();
    try {
      seed({ sessions: [waiting('a', 5), makeSession({ id: 'i', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN }), makeSession({ id: 'd', projectId: 'p1' })], permissions: [ask('a', 5)], attention: [item('a', 5), item('d', 2, 'done')] });
      for (const w of [1926, 1664, 1184]) { ro.resizeAll(w); expect(screen.getByTestId('inbox-columns').getAttribute('data-columns')).toBe('1'); }
      const order = [...screen.getByTestId('inbox-columns').querySelectorAll('[data-testid^="inbox-col-"]')].map((e) => e.getAttribute('data-testid'));
      expect(order).toEqual(['inbox-col-needs', 'inbox-col-review', 'inbox-col-working']);
    } finally { ro.restore(); }
  });

  it('Working: a row is the chat and how long it has worked; nothing on the page stops it', async () => {
    const release = vi.fn(() => ({ stopped: true }));
    seed({
      sessions: [waiting('a', 5), makeSession({ id: 'w1', projectId: 'p1', title: 'Build it', status: 'working', lastActivityAt: NOW - 125_000 }), makeSession({ id: 'w2', projectId: 'p1', title: 'Pack it', status: 'working', lastActivityAt: NOW - 60_000 })],
      permissions: [ask('a', 5)], attention: [item('a', 5)], handlers: { 'session.release': release as never },
    });
    const rows = screen.getAllByTestId('inbox-working-row');
    expect(rows.map((r) => r.getAttribute('data-session'))).toEqual(['w1', 'w2']);
    expect(within(rows[0]!).getByTestId('row-chat')).toHaveTextContent('Build it');
    expect(within(rows[0]!).getByTestId('row-elapsed')).toHaveTextContent('2 min');
    expect(within(rows[0]!).queryByTestId('row-stop')).toBeNull();
    expect(release).not.toHaveBeenCalled();
  });

  it('Working shows 12 and then "Show n more"', async () => {
    const sessions = Array.from({ length: 15 }, (_, i) => makeSession({ id: `w${i}`, projectId: 'p1', title: `Job ${i}`, status: 'working', lastActivityAt: NOW - (i + 1) * MIN }));
    const { user } = seed({ sessions });
    await user.click(await screen.findByTestId('home-link-working'));
    expect(screen.getAllByTestId('inbox-working-row')).toHaveLength(HOME_PAGE.workingShown);
    await user.click(screen.getByTestId('inbox-working-more'));
    expect(screen.getAllByTestId('inbox-working-row')).toHaveLength(15);
  });

  it('Reviewed today: closed at first; its rows say the outcome, newest first; a failed turn is not among them; Review in the menu opens the changes of that turn', async () => {
    const sessions = Array.from({ length: 12 }, (_, i) => makeSession({ id: `d${i}`, projectId: 'p1', title: `Task ${i}` }));
    const results = sessions.map((s, i) => result(s.id, { finishedAt: NOW - (i + 1) * MIN, ...(i === 1 ? { files: { count: 0, add: 0, del: 0, list: [], diff: false }, spokenSummary: null, summaryId: null } : {}), ...(i === 2 ? { outcome: 'failed' as const } : {}) }));
    const { user, store } = seed({ sessions, results });
    await waitFor(() => expect(screen.getByTestId('home-link-reviewed')).toHaveTextContent('Reviewed today11'));
    expect(screen.queryByTestId('inbox-done-row')).toBeNull();
    await user.click(screen.getByTestId('home-link-reviewed'));
    const rows = screen.getAllByTestId('inbox-done-row');
    expect(rows).toHaveLength(11);
    expect(rows.map((r) => r.getAttribute('data-session')).slice(0, 3)).toEqual(['d0', 'd1', 'd3']);
    expect(within(rows[0]!).getByTestId('row-outcome')).toHaveTextContent('Renamed the button.');
    expect(within(rows[1]!).getByTestId('row-outcome')).toHaveTextContent(HOME_PAGE.copy.list.noSummary);
    await user.click(within(rows[0]!).getByRole('button', { name: HOME_PAGE.copy.menu }));
    await user.click(screen.getByRole('menuitem', { name: /Review/ }));
    await waitFor(() => expect(store.getState().diffTarget).toEqual({ sessionId: 'd0', messageId: 'sum-d0' }));
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'files' }); // ticket 1930: Changes is a view inside Files
  });

  it('a chat that finished but waits or works now is listed in its own group, not twice', async () => {
    seed({ sessions: [waiting('a', 5), makeSession({ id: 'b', projectId: 'p1', status: 'working' })], permissions: [ask('a', 5)], attention: [item('a', 5)], results: [result('a'), result('b')] });
    await waitFor(() => expect(screen.getByTestId('inbox-counts')).toHaveTextContent('1 needs you · 1 working · 0 done today'));
    expect(screen.queryAllByTestId('inbox-done-row')).toHaveLength(0);
  });

  it('Uncommitted work and My tickets are two quiet words; each opens its own list (IDX-1602)', async () => {
    const card = { projectId: 'p2', description: null, descriptionSource: null, stack: [], monorepo: false, git: true, remote: null, branch: 'main', dirty: 3, unpushed: 0, chats: 0, lastActivityAt: NOW - 120 * 86_400_000, lastActivitySource: 'commit', state: 'dormant', unsaved: true, unsavedReasons: ['dirty'], suggestArchive: false, folderMissing: false, sampled: false, computedAt: NOW };
    const client = createFakeHost({ 'session.results': () => [] });
    const { user } = renderWithIdx(<InboxPage />, {
      client, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], view: 'home', projectCards: { p2: card as never }, sessions: { t: makeSession({ id: 't', projectId: 'p1', lastActivityAt: NOW - MIN, labels: { ticket: 'IDX-9' } }) } },
    });
    expect(await screen.findByTestId('inbox-calm')).toBeInTheDocument();
    expect(screen.getByTestId('home-link-unsaved')).toHaveTextContent(WORDS.inbox.uncommitted);
    expect(screen.getByTestId('home-link-tickets')).toHaveTextContent(WORDS.inbox.tickets);
    expect(screen.queryByTestId('inbox-unsaved-row')).toBeNull();
    await user.click(screen.getByTestId('home-link-unsaved'));
    expect(screen.getByTestId('inbox-unsaved-row')).toHaveAttribute('data-project', 'p2');
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('home-link-tickets'));
    expect(screen.getByTestId('inbox-ticket-row')).toHaveAttribute('data-ticket', 'IDX-9');
  });
});

describe('polish: card and Inbox (IDX-1179)', () => {
  it('nothing at all is one plain sentence with nothing under it', async () => {
    seed({ sessions: [] });
    expect(await screen.findByTestId('inbox-calm')).toHaveTextContent(new RegExp(`^${WORDS.inbox.nothing}$`));
  });



  it('the counts line is read aloud and never drawn', () => {
    seed({ sessions: [makeSession({ id: 'w', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN })] });
    expect(screen.getByTestId('inbox-counts').className).toMatch(/sr-only/);
  });

  it('Working: the time reads in seconds under a minute, then in the age words', async () => {
    const { user } = seed({ sessions: [makeSession({ id: 'a', projectId: 'p1', title: 'A', status: 'working', lastActivityAt: NOW - 247_000 }), makeSession({ id: 'b', projectId: 'p1', title: 'B', status: 'working', lastActivityAt: Date.now() - 5_000 })] });
    await user.click(await screen.findByTestId('home-link-working'));
    const el = (id: string) => within(screen.getAllByTestId('inbox-working-row').find((r) => r.getAttribute('data-session') === id)!).getByTestId('row-elapsed');
    expect(el('a')).toHaveTextContent('4 min');
    expect(el('b')).toHaveTextContent(/^\d+s$/);
  });


  it('a row that just moved is "not ready", not disabled: its buttons keep their look, and it ends with the window', async () => {
    const answered = vi.fn(() => ({}));
    const { store } = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5), ask('b', 3)], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    act(() => { store.setState((st) => ({ permissions: { ...st.permissions, a: [] }, attention: st.attention.filter((x) => x.sessionId !== 'a'), sessions: { ...st.sessions, a: { ...st.sessions.a!, status: 'working' } } })); });
    const row = screen.getByTestId('home-needs-row');
    expect(row).toHaveAttribute('data-disarmed');
    expect(within(row).getByTestId('approval-allow')).not.toBeDisabled();
    expect(row.className).not.toMatch(/opacity/);
    await arm();
    expect(screen.getByTestId('home-needs-row')).not.toHaveAttribute('data-disarmed');
  });

  it('an answered row fades first (it keeps its place), then goes and the rows below close up', async () => {
    const safe = { risk: { level: 'safe' as const, reason: 'Reads files' } };
    const { user, store } = seed({ sessions: [waiting('a', 5), waiting('b', 2)], permissions: [ask('a', 5, safe), ask('b', 2, safe)], attention: [item('a', 5), item('b', 2)], handlers: { 'session.answerPermission': (() => ({})) as never } });
    await arm();
    const first = rowOf('a');
    await user.click(within(first).getByTestId('approval-deny'));
    const answeredAt = Date.now();
    act(() => { store.setState((s) => ({ permissions: { ...s.permissions, a: [] }, attention: s.attention.filter((x) => x.sessionId !== 'a'), sessions: { ...s.sessions, a: { ...s.sessions.a!, status: 'working' } } })); });
    // The pointer is still in the column: the row keeps its place and has not started to leave (checked before the pointer moves, so a slow machine cannot beat the linger).
    const ghost = await screen.findByTestId('inbox-row-answered');
    // A very slow machine can pass the settle time before this line runs: then the row has rightly started to leave, and only the order below is checked.
    if (Date.now() - answeredAt < HOME_PAGE.answeredSettleMs - 1500) expect(ghost).not.toHaveAttribute('data-leaving');
    await user.unhover(screen.getByTestId('inbox-col-needs')); // the pointer is out of the column, so the row goes after the linger
    await waitFor(() => expect(screen.getByTestId('inbox-row-answered')).toHaveAttribute('data-leaving'), { timeout: HOME_PAGE.answeredSettleMs * 2 });
    await waitFor(() => expect(screen.queryByTestId('inbox-row-answered')).toBeNull(), { timeout: 1500 });
  }, 30000);
});

describe('the Inbox is the one landing place', () => {
  it('openHome sets view home and the old cockpit id and action are gone', () => {
    const client = createFakeHost();
    const { store } = renderWithIdx(<InboxPage />, { client, state: { projects: P } });
    const actions = createActions(client, store);
    act(() => { store.setState({ view: 'chat' }); actions.openHome(); });
    expect(store.getState().view).toBe('home');
    expect('openCockpit' in actions).toBe(false);
  });

  /* ── ticket 1183 round 2: approval cards, working rows, answered cards ── */


  it('no row has a filled button: many rows are never many main buttons', () => {
    seed({ sessions: [waiting('a', 5), waiting('b', 4)], permissions: [ask('a', 5), ask('b', 4)], attention: [item('a', 5), item('b', 4)] });
    expect(document.querySelectorAll('[data-testid="inbox-col-needs"] [data-variant="primary"]')).toHaveLength(0);
  });


  it('answered: Allow on a Low request offers the way back and Allow now in the Inbox row during the undo window, and Undo sends nothing', async () => {
    const answered = vi.fn(() => ({}));
    const { user } = seed({ sessions: [waiting('a', 5)], permissions: [ask('a', 5, { risk: { level: 'safe', reason: 'Reads files' } })], attention: [item('a', 5)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    await user.click(screen.getByTestId('approval-allow'));
    const line = screen.getByTestId('home-needs-row');
    expect(line).toHaveTextContent('Allowing in 5 s');
    expect(within(line).getByTestId('approval-undo')).toHaveTextContent('Don’t allow yet');
    expect(within(line).getByTestId('approval-send-now')).toHaveTextContent('Allow now');
    await user.click(within(line).getByTestId('approval-undo'));
    expect(answered).not.toHaveBeenCalled();
    expect(screen.getByTestId('approval-allow')).toBeInTheDocument();
  });

  it('Reviewed today is a plain list: no card, no divider under a row', async () => {
    seed({ sessions: [makeSession({ id: 'd0', projectId: 'p1', title: 'Seen' })], results: [result('d0', { finishedAt: NOW - MIN })] });
    fireEvent.click(await screen.findByTestId('home-link-reviewed'));
    const list = screen.getByTestId('inbox-done-row').closest('ul')!;
    expect(list.className).not.toMatch(/divide|border|bg-card/);
  });
});

describe('IDX-1183 UXC: answered cards never move under the pointer', () => {
  const gone = (store: ReturnType<typeof seed>['store'], id: string) => act(() => { store.setState((s) => ({ permissions: { ...s.permissions, [id]: [] }, attention: s.attention.filter((x) => x.sessionId !== id), sessions: { ...s.sessions, [id]: { ...s.sessions[id]!, status: 'working' } } })); });

  it('UX-09: while the pointer rests in the column the answered row stays past the linger, and leaves once it is out (and React is never asked to update a component while it renders)', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const safe = { risk: { level: 'safe' as const, reason: 'Reads files' } };
    const { user, store } = seed({ sessions: [waiting('a', 5), waiting('b', 2)], permissions: [ask('a', 5, safe), ask('b', 2, safe)], attention: [item('a', 5), item('b', 2)], handlers: { 'session.answerPermission': (() => ({})) as never } });
    await arm();
    const first = rowOf('a');
    await user.click(within(first).getByTestId('approval-deny'));
    gone(store, 'a');
    await screen.findByTestId('inbox-row-answered');
    // The pointer is on the column from the click until it leaves: past the linger the row is still there (it used to be dropped under the pointer).
    await act(() => new Promise((r) => setTimeout(r, HOME_PAGE.answeredLingerMs + 1700)));
    expect(screen.getByTestId('inbox-row-answered')).not.toHaveAttribute('data-leaving');
    await user.unhover(screen.getByTestId('inbox-col-needs'));
    await waitFor(() => expect(screen.getByTestId('inbox-row-answered')).toHaveAttribute('data-leaving'), { timeout: 2500 });
    await waitFor(() => expect(screen.queryByTestId('inbox-row-answered')).toBeNull(), { timeout: 1500 });
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('Cannot update a component'))).toEqual([]);
    warn.mockRestore();
  }, 20000);

  it('UX-09: the answered row keeps the height the card had when it was pressed, not the shorter one it shrank to', async () => {
    const heights = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.matches('[data-testid="home-needs-row"], [data-testid="home-needs-row"] > div') ? (this.querySelector('[data-testid="approval-not-now"]') ? 190 : 120) : 0;
    });
    try {
      const { user, store } = seed({ sessions: [waiting('a', 5), waiting('b', 2)], permissions: [ask('a', 5), ask('b', 2)], attention: [item('a', 5), item('b', 2)], handlers: { 'session.answerPermission': (() => ({})) as never } });
      await arm();
      const first = rowOf('a');
      await user.click(within(first).getByTestId('approval-allow'));
      await arm(); // ticket 2032: the second Allow takes no press for a moment
      await user.click(within(first).getByTestId('approval-allow'));
      gone(store, 'a');
      const ghost = await screen.findByTestId('inbox-row-answered');
      expect(ghost.style.minHeight).toBe('190px');
    } finally { heights.mockRestore(); }
  });

  it('UX-10/11: arrow keys pick a row and A / D act on that row only, even when focus was on another control of the page', async () => {
    const answered = vi.fn(() => ({}));
    const safe = { risk: { level: 'safe' as const, reason: 'x' } };
    const { user } = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5, safe), ask('b', 3, safe)], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    const [older, newer] = screen.getAllByTestId('home-needs-row');
    // Nothing is picked yet: a key answers nothing.
    await user.keyboard('d');
    expect(answered).not.toHaveBeenCalled();
    within(older!).getByTestId('row-title').focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(newer).toHaveAttribute('data-active');
    expect(newer!.querySelector('[data-selected]')).not.toBeNull();
    expect(older!.querySelector('[data-selected]')).toBeNull();
    await arm();
    await user.keyboard('d');
    expect(answered).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'b', decision: 'deny' }));
  });

  it('R3-11: a keyboard answer never picks the next request; the next key goes on to the row that took its place', async () => {
    const safe = { risk: { level: 'safe' as const, reason: 'Reads files' } };
    const answered = vi.fn(() => ({}));
    const { user, store } = seed({
      sessions: [waiting('a', 5), waiting('b', 2)],
      permissions: [ask('a', 5, safe), ask('b', 2, { risk: { level: 'serious', reason: 'Deletes the build' }, input: { command: 'rm -rf ./build' } })],
      attention: [item('a', 5), item('b', 2)],
      handlers: { 'session.answerPermission': answered as never },
    });
    await arm();
    await user.keyboard('{ArrowDown}');
    await user.keyboard('d');
    gone(store, 'a');
    const high = await waitFor(() => { const r = screen.getByTestId('home-needs-row'); expect(r).toHaveAttribute('data-session', 'b'); return r; });
    expect(high).not.toHaveAttribute('data-active');
    await arm();
    await user.keyboard('d');
    expect(answered).toHaveBeenCalledTimes(1);
    await user.keyboard('j');
    expect(screen.getByTestId('home-needs-row')).toHaveAttribute('data-active');
    await user.keyboard('d');
    expect(answered).toHaveBeenCalledTimes(2);
    expect(answered).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'b', decision: 'deny' }));
  });
});
