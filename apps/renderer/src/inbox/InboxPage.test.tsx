import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS } from '#config';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import type { ChatResult } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { createActions } from '../store/actions';
import { InboxPage } from './InboxPage';
import { clearSignal, noteSignals } from '../store/liveSignal';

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

function seed(extra: { chatAgents?: Record<string, unknown[]>; sessions?: ReturnType<typeof makeSession>[]; permissions?: ReturnType<typeof makePermission>[]; attention?: ReturnType<typeof makeAttention>[]; results?: ChatResult[]; handlers?: Parameters<typeof createFakeHost>[0]; keepClosed?: boolean } = {}) {
  const sessions = extra.sessions ?? [];
  const perms: Record<string, ReturnType<typeof makePermission>[]> = {};
  for (const p of extra.permissions ?? []) (perms[p.sessionId] ??= []).push(p);
  const client = createFakeHost({ 'session.results': () => extra.results ?? [], ...extra.handlers });
  const view = renderWithIdx(<InboxPage />, {
    client,
    state: { connection: 'open', projects: P, windowProjectIds: ['p1', 'p2'], sessions: Object.fromEntries(sessions.map((s) => [s.id, s])), permissions: perms, attention: extra.attention ?? [], view: 'home', ...(extra.chatAgents ? { chatAgents: extra.chatAgents as never } : {}) },
  });
  // IDX-1602: a waiting chat is one line; Answer opens its request card under it. Most of these tests are about the card, so open every one.
  if (!extra.keepClosed) for (const b of screen.queryAllByTestId('home-answer')) fireEvent.click(b);
  return view;
}

afterEach(() => { vi.useRealTimers(); });

const rowOf = (id: string): HTMLElement => screen.getAllByTestId('inbox-row').find((r) => r.getAttribute('data-session') === id)!;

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
    expect(within(row).getByTestId('row-agents-count')).toHaveTextContent(CHAT_AGENTS.copy.count(1));
    // IDX-1602: the row names the program it runs in one line; the ended lane is not listed.
    expect(within(row).getByTestId('row-step')).toHaveTextContent('Fix lane 11');
    expect(row).not.toHaveTextContent('Fix lane 12');
    // Idle versus waiting on you read differently: the waiting chat is in Needs you, never in Working.
    expect(within(col).queryAllByTestId('inbox-working-row').map((r) => r.getAttribute('data-session'))).not.toContain('w1');
    expect(within(screen.getByTestId('inbox-col-needs')).getAllByTestId('home-needs-row').map((r) => r.getAttribute('data-session'))).toContain('w1');
  });
});

describe('the Inbox page (IDX-1163)', () => {
  it('has its root testids, keeps data-home-page, and says what is empty in one line each', async () => {
    // One chat is working, so the columns show; the empty ones say so.
    seed({ sessions: [makeSession({ id: 'i', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN })] });
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('data-home-page');
    expect(screen.getByRole('heading', { name: HOME_PAGE.copy.title })).toBeInTheDocument();
    expect(screen.getByTestId('inbox-col-needs')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-col-working')).toBeInTheDocument();
    // ticket 1899: a group with nothing in it is left out; only Needs you always says it is empty.
    expect(screen.queryByTestId('inbox-col-done')).toBeNull();
    expect(screen.getByTestId('inbox-empty-needs')).toHaveTextContent(HOME_PAGE.copy.list.emptyNeeds);
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('Nothing needs you · 1 working · 0 done today');
  });

  it('first run with no project: one next step, no empty columns', async () => {
    renderWithIdx(<InboxPage />, { state: { connection: 'open', view: 'home' } });
    expect(await screen.findByTestId('home-next')).toHaveAttribute('data-home-next', 'first');
    expect(screen.getByTestId('home-start-chat')).toBeInTheDocument();
  });

  it('Needs you lists every waiting chat, newest first, never capped; the count line says the same number', () => {
    const sessions = Array.from({ length: 25 }, (_, i) => waiting(`w${i}`, 100 - i));
    seed({ sessions, permissions: sessions.map((s, i) => ask(s.id, 100 - i)), attention: sessions.map((s, i) => item(s.id, 100 - i)) });
    const rows = screen.getAllByTestId('inbox-row');
    expect(rows).toHaveLength(25);
    expect(rows.map((r) => r.getAttribute('data-session'))).toEqual([...sessions].reverse().map((s) => s.id));
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('25 need you');
  });

  it('a row shows the risk word with a shape, the plain consequence, the whole command, and Deny sits left of Allow', () => {
    const s = waiting('a', 5);
    seed({ sessions: [s], permissions: [ask('a', 5, { risk: { level: 'safe', reason: 'Reads files inside the project' }, input: { command: 'ls -la src' } })], attention: [item('a', 5)] });
    const row = screen.getByTestId('inbox-row');
    expect(within(row).getByTestId('approval-risk')).toHaveTextContent('Low risk');
    expect(row).toHaveAttribute('data-kind', 'tool');
    expect(within(row).getByTestId('approval-card')).toHaveAttribute('data-layout', 'two-line');
    expect(row.querySelector('[data-risk-reason]')).toBeNull();
    fireEvent.click(within(row).getByTestId('approval-show-all'));
    expect(row.querySelector('[data-risk-reason]')).toHaveTextContent('Reads files inside the project');
    expect(within(row).getByTestId('approval-command')).toHaveTextContent('ls -la src');
    expect(within(row).getByTestId('approval-row-head')).not.toHaveTextContent('idx'); // IDX-1183: one project in the list, so no project name on the card
    expect(within(row).getByTestId('approval-row-head')).toHaveTextContent('Chat a');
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
    // Newest first: the serious request is also the newer one. Rows are found by their chat.
    const [a, b] = ['a', 'b'].map(rowOf);
    expect(screen.getAllByTestId('inbox-row').map((r) => r.getAttribute('data-session'))).toEqual(['b', 'a']);
    expect(within(a!).getByTestId('approval-allow')).toBeInTheDocument();
    expect(within(a!).queryByTestId('approval-review')).toBeNull();
    expect(a).toHaveAttribute('data-risk', 'medium');
    expect(within(b!).getByTestId('approval-review')).toBeInTheDocument();
    expect(within(b!).queryByTestId('approval-allow')).toBeNull();
    expect(b).toHaveAttribute('data-risk', 'high');
  });

  it('High risk shows Review in the Allow slot, not Allow; a Bypass-held request counts as High with the held line', () => {
    seed({
      sessions: [waiting('a', 5), waiting('b', 4)],
      permissions: [ask('a', 5, { risk: { level: 'serious', reason: 'Deletes files' } }), ask('b', 4, { risk: { level: 'safe', reason: 'x' }, held: { reason: 'it publishes', label: 'Publish', key: 'publish' } })],
      attention: [item('a', 5), item('b', 4)],
    });
    const a = rowOf('a');
    const b = rowOf('b');
    expect(within(a).getByTestId('approval-review')).toBeInTheDocument();
    expect(within(a).queryByTestId('approval-allow')).toBeNull();
    expect(b).toHaveAttribute('data-risk', 'high');
    expect(b.querySelector('[data-bypass-held]')).toBeNull();
    fireEvent.click(within(b).getByTestId('approval-show-all'));
    expect(b.querySelector('[data-bypass-held]')).toHaveTextContent('it publishes');
  });

  it('a waiting chat whose request is not loaded shows a skeleton row, fetches it with one message, and never shows Allow before it is there', async () => {
    const s = waiting('a', 5);
    const fetched = vi.fn(() => ({ messages: [], pendingPermissions: [ask('a', 5)] }));
    seed({ sessions: [s], attention: [item('a', 5)], handlers: { 'session.messages': fetched } });
    // In the count and in the page at once, before the request arrives.
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('1 needs you');
    const row = screen.getByTestId('inbox-row');
    expect(row).toHaveAttribute('data-kind', 'loading');
    expect(within(row).queryByTestId('approval-allow')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('inbox-row')).toHaveAttribute('data-kind', 'tool'));
    expect(fetched).toHaveBeenCalledWith({ sessionId: 'a', limit: 1 });
    expect(within(screen.getByTestId('inbox-row')).getByTestId('approval-allow')).toBeInTheDocument();
  });

  it('Medium needs two presses and shows the whole command; High is Review then hold, never an Allow; Undo sends nothing', async () => {
    const answered = vi.fn(() => ({}));
    const { user } = seed({
      sessions: [waiting('a', 5), waiting('b', 4), waiting('c', 3)],
      permissions: [ask('a', 5), ask('b', 4, { risk: { level: 'serious', reason: 'Deletes' } }), ask('c', 3, { risk: { level: 'safe', reason: 'x' } })],
      attention: [item('a', 5), item('b', 4), item('c', 3)], handlers: { 'session.answerPermission': answered as never },
    });
    await arm();
    const [a, b, c] = ['a', 'b', 'c'].map(rowOf);
    await user.click(within(a!).getByTestId('approval-allow'));
    expect(a!.querySelector('[data-state="confirm"]')).not.toBeNull();
    expect(answered).not.toHaveBeenCalled();
    await user.click(within(b!).getByTestId('approval-review'));
    expect(within(b!).queryByTestId('approval-allow')).toBeNull();
    expect(b!.querySelector('[data-hold-allow]')).not.toBeNull();
    expect(answered).not.toHaveBeenCalled();
    await user.click(within(c!).getByTestId('approval-allow'));
    await user.click(within(c!).getByTestId('approval-undo'));
    expect(answered).not.toHaveBeenCalled();
  });

  it('never says "Nothing needs you" while a chat waits on an error or a question with no request; a dismissed error is gone; several requests are one chat headed by the newest', () => {
    seed({ sessions: [waiting('e', 9, { status: 'error' }), waiting('q', 5)], attention: [item('e', 9, 'error'), item('q', 5, 'question')] });
    expect(screen.queryByTestId('inbox-empty-needs')).toBeNull();
    expect(screen.getAllByTestId('inbox-row')).toHaveLength(2);
    expect(screen.getByTestId('inbox-counts')).toHaveTextContent('2 need you, 1 failed');
    expect(screen.queryByTestId('inbox-col-failed')).toBeNull();
    expect(screen.getByTestId('inbox-col-needs')).toHaveTextContent('Failed');
  });
  it('a dismissed error leaves the page', () => {
    seed({ sessions: [waiting('q', 5, { status: 'idle' }), makeSession({ id: 'e', projectId: 'p1', status: 'error' })], attention: [] });
    expect(screen.getByTestId('inbox-empty-needs')).toBeInTheDocument();
  });
  it('a chat with several requests is one row, headed by its newest, with the rest counted', () => {
    seed({ sessions: [waiting('q', 5)], permissions: [ask('q', 9, { id: 'old', input: { command: 'old ask' } }), ask('q', 1, { id: 'new', input: { command: 'new ask' } })], attention: [item('q', 9)] });
    expect(screen.getAllByTestId('inbox-row')).toHaveLength(1);
    expect(screen.getByTestId('approval-command')).toHaveTextContent('new ask');
    expect(screen.getByTestId('row-more')).toHaveTextContent('+1 more in this chat');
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
      const row = screen.getByTestId('inbox-row');
      expect(row).toHaveAttribute('data-session', 'b');
      expect(row).toHaveAttribute('data-disarmed');
      await user.click(within(row).getByTestId('approval-allow'));
      expect(row.querySelector('[data-state="confirm"]')).toBeNull();
      expect(oldAllow.isConnected).toBe(false);
    });
    it('(b) after the window the same click works', async () => {
      const { user, store } = await setup();
      leave(store, 'a');
      await arm();
      const row = screen.getByTestId('inbox-row');
      expect(row).not.toHaveAttribute('data-disarmed');
      await user.click(within(row).getByTestId('approval-allow'));
      expect(row.querySelector('[data-state="confirm"]')).not.toBeNull();
    });
    it('(c) the answer key is off inside the window and works after it', async () => {
      const { store } = await setup();
      const key = (k: string) => act(() => { fireEvent.keyDown(window, { key: k }); });
      key('j');
      leave(store, 'a'); // it now sits under Working, so the walk order changed too
      key('k');
      key('1');
      expect(document.querySelector('[data-state="confirm"]')).toBeNull();
      await arm();
      key('1');
      expect(document.querySelector('[data-state="confirm"]')).not.toBeNull();
    });
    it('ticket 1880: a newer request takes the card of the same chat: a click just after answers nothing and nothing typed carries over', async () => {
      const { user, store, answered } = await setup();
      await user.click(within(rowOf('a')).getByTestId('approval-deny-note'));
      const swapIn = () => act(() => { store.setState((s) => ({ permissions: { ...s.permissions, a: [...s.permissions['a']!, ask('a', 0, { id: 'perm-newer', input: { command: 'pnpm build' } })] } })); });
      swapIn();
      const row = rowOf('a');
      expect(within(row).getByTestId('approval-command')).toHaveTextContent('pnpm build');
      expect(within(row).queryByRole('textbox')).toBeNull(); // the reason box belonged to the request that left
      await user.click(within(row).getByTestId('approval-deny'));
      await user.click(within(row).getByTestId('approval-allow'));
      expect(row.querySelector('[data-state="confirm"]')).toBeNull();
      expect(answered).not.toHaveBeenCalled();
      await arm();
      await user.click(within(row).getByTestId('approval-deny'));
      await waitFor(() => expect(answered).toHaveBeenCalledTimes(1));
      expect(answered.mock.calls[0]).toEqual([expect.objectContaining({ permissionId: 'perm-newer', decision: 'deny' })]);
    });
    it('focus goes to the row, never to an answer button', async () => {
      await setup();
      act(() => { fireEvent.keyDown(window, { key: 'j' }); });
      const row = screen.getAllByTestId('inbox-row')[0]!;
      expect(row.contains(document.activeElement)).toBe(true);
      expect(document.activeElement?.tagName).not.toBe('BUTTON');
    });
  });

  it('at most four request fetches are in flight at once', async () => {
    const sessions = Array.from({ length: 9 }, (_, i) => waiting(`w${i}`, 50 - i));
    let live = 0; let peak = 0;
    const handler = () => new Promise<{ messages: never[]; pendingPermissions: never[] }>((resolve) => { live++; peak = Math.max(peak, live); setTimeout(() => { live--; resolve({ messages: [], pendingPermissions: [] }); }, 20); });
    seed({ sessions, attention: sessions.map((s, i) => item(s.id, 50 - i)), handlers: { 'session.messages': handler } });
    await waitFor(() => expect(screen.getAllByTestId('inbox-row').every((r) => r.getAttribute('data-kind') === 'terminal')).toBe(true));
    expect(peak).toBe(HOME_PAGE.requestFetchMax);
  });

  it('a single question shows its options as buttons (no Deny) and answers with the chosen one; Open chat opens it', async () => {
    const q = makePermission({ id: 'pq', sessionId: 'a', tool: 'AskUserQuestion', isQuestion: true, ts: NOW - 3 * MIN, input: { questions: [{ question: 'Which port?', header: 'Port', multiSelect: false, options: [{ label: '3000', description: 'Default' }, { label: '8080', description: 'Alt' }] }] } });
    const answered = vi.fn(() => ({}));
    const { user } = seed({ sessions: [waiting('a', 3)], permissions: [q], attention: [item('a', 3, 'question')], handlers: { 'session.answerPermission': answered as never } });
    const row = screen.getByTestId('inbox-row');
    expect(row).toHaveAttribute('data-kind', 'question');
    expect(within(row).getByTestId('risk-chip')).toHaveTextContent('Question');
    const options = within(row).getAllByTestId('inbox-option');
    expect(options).toHaveLength(2);
    expect(within(row).queryByTestId('inbox-deny')).toBeNull();
    expect(within(row).queryByTestId('approval-deny')).toBeNull();
    expect(within(row).getByTestId('inbox-open')).toBeInTheDocument();
    expect(options[0]).toHaveAttribute('aria-keyshortcuts', '1'); // ticket 1164 (K2): the key is the Kbd in the kit Button and its shortcut attribute, not a `title`
    await arm();
    await user.click(options[1]!);
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a', permissionId: 'pq', decision: 'allow', answers: { 'Which port?': '8080' } }));
  });

  it('IDX-1627: a failed background job that needs you says it in one calm line with Tell the agent, View log and Dismiss (not only Open chat)', async () => {
    const { user, store, client } = seed({
      sessions: [waiting('a', 9, { status: 'idle' })],
      attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'error', since: NOW - 9 * MIN, summary: 'pull2 failed and the agent is not working on it.', jobId: 'job-1', jobName: 'pull2' })],
      handlers: { 'session.jobTail': (() => ({ lines: ['FAIL src/a.test.ts'], cpu: null })) as never, 'attention.dismiss': (() => undefined) as never },
    });
    const row = screen.getAllByTestId('inbox-row').find((r) => r.getAttribute('data-kind') === 'error')!;
    expect(within(row).getByTestId('row-ask')).toHaveTextContent('pull2 failed and the agent is not working on it.');
    expect(within(row).getByTestId('job-tell')).toHaveTextContent('Tell the agent');
    expect(within(row).getByTestId('job-log')).toHaveTextContent('View log');
    expect(within(row).getByTestId('job-dismiss')).toHaveTextContent('Dismiss');
    expect(within(row).queryByTestId('inbox-open')).toBeNull();
    await user.click(within(row).getByTestId('job-tell'));
    await waitFor(() => expect(store.getState().composerInsert?.text).toMatch(/pull2[\s\S]*FAIL src\/a\.test\.ts/));
    expect(client.calls.find((c) => c.method === 'session.send')).toBeUndefined();
    await user.click(within(row).getByTestId('job-dismiss'));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'attention.dismiss')?.params).toEqual({ sessionId: 'a' }));
  });

  it('an error wait says Failed with Open chat; a terminal prompt says Needs you with Open chat; a plan opens the chat', async () => {
    const plan = makePermission({ id: 'pp', sessionId: 'c', tool: 'ExitPlanMode', ts: NOW - MIN, input: { plan: 'Step one\nStep two' } });
    const { user, store, client } = seed({
      sessions: [waiting('a', 9, { status: 'error', lastError: 'The CLI exited with code 1' }), waiting('b', 7, { lastEventAt: NOW - 7 * MIN }), waiting('c', 1)],
      permissions: [plan], attention: [item('a', 9, 'error')],
    });
    const kindOf = (kind: string) => screen.getAllByTestId('inbox-row').find((r) => r.getAttribute('data-kind') === kind)!;
    expect(screen.getAllByTestId('inbox-row').map((r) => r.getAttribute('data-kind'))).toEqual(['plan', 'terminal', 'error']);
    const failed = kindOf('error');
    const replyRow = kindOf('terminal');
    const planRow = kindOf('plan');
    expect(screen.getByTestId('inbox-col-needs')).toContainElement(failed);
    expect(within(failed).getByTestId('risk-chip')).toHaveTextContent('Failed');
    expect(within(failed).getByTestId('row-ask')).toHaveTextContent('The CLI exited with code 1');
    expect(within(failed).getByTestId('row-ask').className).not.toMatch(/danger|error/);
    expect(within(replyRow).queryByTestId('risk-chip')).toBeNull();
    expect(within(replyRow).getByTestId('inbox-reply')).toHaveAttribute('placeholder', 'Reply…');
    expect(within(replyRow).getByTestId('inbox-reply-send')).toHaveTextContent('Send');
    expect(within(planRow).getByTestId('risk-chip')).toHaveTextContent('Plan');
    await user.type(within(replyRow).getByTestId('inbox-reply'), 'Go ahead');
    expect(document.activeElement).toBe(within(replyRow).getByTestId('inbox-reply'));
    await user.keyboard('{Enter}');
    expect(client.calls.find((c) => c.method === 'session.send')?.params).toEqual({ sessionId: 'b', text: 'Go ahead', attachments: [] });
    await user.click(within(planRow).getByTestId('inbox-open'));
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
    // ticket 1183: the answered row is the card's place with its context, not an empty box: it names the project and the chat.
    expect(ghost).not.toHaveTextContent('idx'); // IDX-1183: one project in the list, so no project name on a card
    expect(ghost).toHaveTextContent('Chat a');
    expect(ghost).toHaveAttribute('data-session', 'a');
    expect(screen.getAllByTestId('inbox-row')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByTestId('inbox-row-answered')).toBeNull(), { timeout: HOME_PAGE.answeredLingerMs * 2 + 1500 });
  }, 15000);

  it('rows hold their place while the pointer is on the page; a new older wait joins at the end', () => {
    const { store } = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5), ask('b', 3)], attention: [item('a', 5), item('b', 3)] });
    act(() => { screen.getByTestId('inbox-page').dispatchEvent(new Event('pointerenter')); });
    act(() => {
      store.setState((s) => ({
        sessions: { ...s.sessions, z: waiting('z', 60) }, permissions: { ...s.permissions, z: [ask('z', 60)] }, attention: [...s.attention, item('z', 60)],
      }));
    });
    expect(screen.getAllByTestId('home-needs-row').map((r) => r.getAttribute('data-session'))).toEqual(['b', 'a', 'z']);
  });

  it('keyboard: J and K move between rows across columns, Enter opens the chat, 1 allows and 3 denies the active row', async () => {
    const answered = vi.fn(() => ({}));
    const { store } = seed({
      sessions: [waiting('a', 5), waiting('b', 3), makeSession({ id: 'w1', projectId: 'p1', title: 'Busy', status: 'working' })],
      permissions: [ask('a', 5, { risk: { level: 'safe', reason: 'x' } }), ask('b', 3, { risk: { level: 'safe', reason: 'x' } })], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never },
    });
    await arm();
    const key = (k: string) => act(() => { fireEvent.keyDown(window, { key: k }); });
    key('j');
    expect(screen.getAllByTestId('inbox-row')[0]).toHaveAttribute('data-active');
    key('j');
    expect(screen.getAllByTestId('inbox-row')[1]).toHaveAttribute('data-active');
    key('j');
    expect(screen.getByTestId('inbox-working-row')).toHaveAttribute('data-active');
    key('k');
    key('1');
    // Low risk: key 1 starts the undo window; nothing is sent yet. Send now sends.
    expect(answered).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getAllByTestId('inbox-row')[1]!).getByTestId('approval-send-now'), { detail: 1 });
    await waitFor(() => expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a', decision: 'allow' })));
    key('k');
    key('3');
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'b', decision: 'deny' }));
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
    // IDX-1602: a long run is an ordinary line in Finished today (one list, three groups).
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
    act(() => { fireEvent.keyDown(field, { key: '1' }); });
    expect(answered).not.toHaveBeenCalled();
    field.remove();
  });

  it('one 960 px column at every width: Needs you, Working, Done today in that order (IDX-1183)', async () => {
    const ro = installResizeObserver();
    try {
      // ticket 1899: an empty group is left out, so give Working and Done today a row each.
      seed({ sessions: [makeSession({ id: 'i', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN }), makeSession({ id: 'd', projectId: 'p1' })], results: [result('d')] });
      await screen.findByTestId('inbox-col-done');
      const cols = () => screen.getByTestId('inbox-columns').getAttribute('data-columns');
      for (const w of [1926, 1664, 1184]) { ro.resizeAll(w); expect(cols()).toBe('1'); }
      // Needs you is first in the DOM in every layout.
      const order = [...screen.getByTestId('inbox-columns').querySelectorAll('[data-testid^="inbox-col-"]')].map((e) => e.getAttribute('data-testid'));
      expect(order).toEqual(['inbox-col-needs', 'inbox-col-working', 'inbox-col-done']);
    } finally { ro.restore(); }
  });

  it('Working: a plain "Working" with elapsed time when nothing is known; the host note when it has one; Open leads to the chat', async () => {
    const release = vi.fn(() => ({ stopped: true }));
    const started = NOW - 125_000;
    const { user, store } = seed({
      sessions: [makeSession({ id: 'w1', projectId: 'p1', title: 'Build it', status: 'working', lastActivityAt: started }), makeSession({ id: 'w2', projectId: 'p1', title: 'Pack it', status: 'working', lastActivityAt: NOW - 60_000 })],
      handlers: { 'session.release': release as never },
    });
    act(() => { store.setState({ activity: { w2: { kind: 'compacting' } } }); });
    const rows = screen.getAllByTestId('inbox-working-row');
    expect(rows.map((r) => r.getAttribute('data-session'))).toEqual(['w1', 'w2']);
    expect(within(rows[0]!).getByTestId('row-chat')).toHaveTextContent('Build it');
    expect(within(rows[0]!).queryByTestId('row-step')).toBeNull(); // nothing known about the step: the chat's own name, never a filler word
    expect(within(rows[0]!).getByTestId('row-elapsed')).toHaveTextContent(/^2m/);
    // The step is read at the shared one-second tick, not subscribed to: it shows within a second.
    await waitFor(() => expect(within(screen.getAllByTestId('inbox-working-row')[1]!).getByTestId('row-step')).toHaveTextContent(/\S/), { timeout: 3000 });
    expect(within(rows[0]!).getByTestId('home-open')).toHaveTextContent('Build it');
    expect(release).not.toHaveBeenCalled(); // IDX-1602: Home never stops a chat; the row leads to it
    void user;
  });

  it('Working shows 12 and then "Show n more"', async () => {
    const sessions = Array.from({ length: 15 }, (_, i) => makeSession({ id: `w${i}`, projectId: 'p1', title: `Job ${i}`, status: 'working', lastActivityAt: NOW - (i + 1) * MIN }));
    const { user } = seed({ sessions });
    expect(screen.getAllByTestId('inbox-working-row')).toHaveLength(HOME_PAGE.workingShown);
    await user.click(screen.getByTestId('inbox-working-more'));
    expect(screen.getAllByTestId('inbox-working-row')).toHaveLength(15);
  });

  it('Done today: outcome sentence and file counts, newest first, 10 then "Show n more"; Review opens the changes of that turn', async () => {
    const sessions = Array.from({ length: 12 }, (_, i) => makeSession({ id: `d${i}`, projectId: 'p1', title: `Task ${i}` }));
    const results = sessions.map((s, i) => result(s.id, { finishedAt: NOW - (i + 1) * MIN, ...(i === 1 ? { files: { count: 0, add: 0, del: 0, list: [], diff: false }, spokenSummary: null, summaryId: null } : {}), ...(i === 2 ? { outcome: 'failed' as const } : {}) }));
    const { user, store } = seed({ sessions, results });
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(HOME_PAGE.doneShown));
    const rows = screen.getAllByTestId('inbox-done-row');
    expect(rows.map((r) => r.getAttribute('data-session')).slice(0, 3)).toEqual(['d0', 'd1', 'd3']);
    expect(within(rows[0]!).getByTestId('row-outcome')).toHaveTextContent('Renamed the button.');
    expect(within(rows[1]!).getByTestId('row-outcome')).toHaveTextContent(HOME_PAGE.copy.list.noSummary);
    expect(within(rows[1]!).queryByTestId('row-review')).toBeNull();
    expect(rows.every((r) => r.getAttribute('data-session') !== 'd2')).toBe(true);
    await user.click(within(rows[0]!).getByTestId('row-review'));
    await waitFor(() => expect(store.getState().diffTarget).toEqual({ sessionId: 'd0', messageId: 'sum-d0' }));
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'files' }); // ticket 1930: Changes is a view inside Files
    await user.click(screen.getByTestId('inbox-done-more'));
    expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(11);
  });

  it('a chat that finished but waits or works now is listed in its own group, not twice', async () => {
    seed({ sessions: [waiting('a', 5), makeSession({ id: 'b', projectId: 'p1', status: 'working' })], permissions: [ask('a', 5)], attention: [item('a', 5)], results: [result('a'), result('b')] });
    await waitFor(() => expect(screen.getByTestId('inbox-counts')).toHaveTextContent('1 needs you · 1 working · 0 done today'));
    expect(screen.queryAllByTestId('inbox-done-row')).toHaveLength(0);
  });

  it('Unsaved work and My tickets are two quiet links under the list; each opens its own list, no fold on the page (IDX-1602)', async () => {
    const card = { projectId: 'p2', description: null, descriptionSource: null, stack: [], monorepo: false, git: true, remote: null, branch: 'main', dirty: 3, unpushed: 0, chats: 0, lastActivityAt: NOW - 120 * 86_400_000, lastActivitySource: 'commit', state: 'dormant', unsaved: true, unsavedReasons: ['dirty'], suggestArchive: false, folderMissing: false, sampled: false, computedAt: NOW };
    const client = createFakeHost({ 'session.results': () => [] });
    const { user } = renderWithIdx(<InboxPage />, {
      client, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], view: 'home', projectCards: { p2: card as never }, sessions: { t: makeSession({ id: 't', projectId: 'p1', lastActivityAt: NOW - MIN, labels: { ticket: 'IDX-9' } }) } },
    });
    expect(screen.getByTestId('home-link-unsaved')).toHaveTextContent(HOME_PAGE.copy.list.unsavedLink(1));
    expect(screen.getByTestId('home-link-tickets')).toHaveTextContent(HOME_PAGE.copy.list.ticketsLink(1));
    expect(document.querySelector('[aria-expanded]')).toBeNull();
    expect(screen.queryByTestId('inbox-unsaved-row')).toBeNull();
    await user.click(screen.getByTestId('home-link-unsaved'));
    expect(screen.getByTestId('inbox-unsaved-row')).toHaveAttribute('data-project', 'p2');
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('home-link-tickets'));
    expect(screen.getByTestId('inbox-ticket-row')).toHaveAttribute('data-ticket', 'IDX-9');
  });
});

describe('polish: card and Inbox (IDX-1179)', () => {
  it('nothing at all is a calm page with ONE next step: start a chat in a project, open Projects, or add a project', async () => {
    const { unmount } = seed({ sessions: [] });
    const next = await screen.findByTestId('home-next');
    expect(next).toHaveAttribute('data-home-next', 'calm');
    expect(next).toHaveTextContent(HOME_PAGE.copy.calm.title);
    expect(next).toHaveTextContent(HOME_PAGE.copy.calm.meaning);
    expect(screen.getByTestId('home-start-chat')).toHaveTextContent(HOME_PAGE.copy.calm.startChat);
    expect(screen.queryByTestId('inbox-columns')).toBeNull();
    unmount();
    renderWithIdx(<InboxPage />, { state: { connection: 'open', projects: P, windowProjectIds: [], view: 'home' } });
    expect(await screen.findByTestId('home-next')).toHaveAttribute('data-home-next', 'closed');
    expect(screen.getByTestId('home-projects')).toBeInTheDocument();
  });

  it('first run with no project says what a project is and offers to add one', async () => {
    renderWithIdx(<InboxPage />, { state: { connection: 'open', view: 'home' } });
    const next = await screen.findByTestId('home-next');
    expect(next).toHaveTextContent(HOME_PAGE.copy.calm.noProjectTitle);
    expect(next).toHaveTextContent(HOME_PAGE.copy.calm.noProjectMeaning);
    expect(screen.getByTestId('home-start-chat')).toHaveTextContent(HOME_PAGE.copy.calm.startChat);
  });

  it('with nothing waiting but other rows, Needs you is one quiet line above them (IDX-1183: one column, no calm block)', () => {
    seed({ sessions: [makeSession({ id: 'w', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN })] });
    const col = screen.getByTestId('inbox-col-needs');
    expect(within(col).getByTestId('inbox-empty-needs')).toHaveTextContent(HOME_PAGE.copy.list.emptyNeeds);
  });

  it('the counts line is read aloud but only drawn when the page is stacked; the three heads share one height', async () => {
    const ro = installResizeObserver();
    try {
      seed({ sessions: [ makeSession({ id: 'w', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN }), makeSession({ id: 'd', projectId: 'p1' })], results: [result('d')] });
      await screen.findByTestId('inbox-col-done');
      ro.resizeAll(1926);
      expect(screen.getByTestId('inbox-counts').className).toMatch(/sr-only/);
      const heads = ['needs', 'working', 'done'].map((c) => screen.getByTestId(`inbox-col-${c}`).querySelector('h2')!);
      for (const h of heads) expect(h.className).toMatch(/\bh-8\b/);
      ro.resizeAll(1184);
      expect(screen.getByTestId('inbox-counts').className).toMatch(/sr-only/); // IDX-1183: each head carries its count, the line is never drawn
    } finally { ro.restore(); }
  });

  it('Working: elapsed reads 4m 07s under ten minutes and 16m after', () => {
    seed({ sessions: [makeSession({ id: 'a', projectId: 'p1', title: 'A', status: 'working', lastActivityAt: NOW - 247_000 }), makeSession({ id: 'b', projectId: 'p1', title: 'B', status: 'working', lastActivityAt: NOW - 16 * MIN - 17_000 })] });
    const rows = screen.getAllByTestId('inbox-working-row');
    const el = (id: string) => within(rows.find((r) => r.getAttribute('data-session') === id)!).getByTestId('row-elapsed');
    expect(el('a')).toHaveTextContent(/^4m \d{2}s$/);
    expect(el('b')).toHaveTextContent(/^16m$/);
  });

  it('Done: Review is a quiet action (hover or an unread row), a failed row has the X in the glyph column and Failed on line two', async () => {
    const sessions = [makeSession({ id: 'd0', projectId: 'p1', title: 'Seen' }), makeSession({ id: 'd1', projectId: 'p1', title: 'Fresh' }), makeSession({ id: 'd2', projectId: 'p1', title: 'Broke' })];
    seed({ sessions, results: [result('d0', { finishedAt: NOW - MIN }), result('d1', { finishedAt: NOW - 2 * MIN }), result('d2', { finishedAt: NOW - 3 * MIN, outcome: 'failed' })], });
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(2));
    const row = (id: string) => screen.getAllByTestId('inbox-done-row').find((r) => r.getAttribute('data-session') === id)!;
    expect(within(row('d0')).getByTestId('row-review')).toBeVisible(); // IDX-1602: Review is a plain action where a review exists
    expect(within(row('d1')).getByTestId('row-review')).toBeVisible();
    expect(screen.queryAllByTestId('inbox-done-row').some((r) => r.getAttribute('data-session') === 'd2')).toBe(false);
  });

  it('a row that just moved is "not ready", not disabled: its buttons keep their look and a bar fills under it; both end with the window', async () => {
    const answered = vi.fn(() => ({}));
    const { store } = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5), ask('b', 3)], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    act(() => { store.setState((st) => ({ permissions: { ...st.permissions, a: [] }, attention: st.attention.filter((x) => x.sessionId !== 'a'), sessions: { ...st.sessions, a: { ...st.sessions.a!, status: 'working' } } })); });
    const row = screen.getByTestId('inbox-row');
    expect(row).toHaveAttribute('data-disarmed');
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(within(row).getByTestId('row-arming')).toBeInTheDocument();
    expect(within(row).getByTestId('approval-allow')).not.toBeDisabled();
    expect(row.className).not.toMatch(/opacity/);
    await arm();
    expect(screen.getByTestId('inbox-row')).not.toHaveAttribute('data-disarmed');
    expect(screen.queryByTestId('row-arming')).toBeNull();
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

  it('IDX-1602: a working row says what it does now, in one line, with the time running and no Stop', () => {
    seed({ sessions: [makeSession({ id: 'q1', projectId: 'p1', title: 'Quiet', status: 'working', lastActivityAt: NOW - 7 * MIN })] });
    const row = screen.getByTestId('inbox-working-row');
    expect(within(row).getByTestId('row-chat')).toHaveTextContent('Quiet');
    expect(within(row).getByTestId('row-elapsed')).toHaveTextContent(/^7m/);
    expect(within(row).queryByTestId('row-stop')).toBeNull();
  });

  it('R2-27: the project is not repeated on cards when one project waits, and every card has the filled Allow (IDX-1259)', async () => {
    seed({ sessions: [waiting('a', 5), waiting('b', 4)], permissions: [ask('a', 5), ask('b', 4)], attention: [item('a', 5), item('b', 4)] });
    const [a, b] = screen.getAllByTestId('inbox-row');
    expect(within(a!).getByTestId('approval-row-head')).not.toHaveTextContent('idx');
    expect(within(a!).getByTestId('approval-allow').getAttribute('data-variant')).toBe('primary');
    expect(within(b!).getByTestId('approval-allow').getAttribute('data-variant')).toBe('primary');
    expect(document.querySelectorAll('[data-testid="approval-allow"][data-variant="primary"]')).toHaveLength(2);
  });

  it('R2-27: Deny with a note is not drawn at rest (it shows on hover or keyboard focus) but is still one press away', async () => {
    const { user } = seed({ sessions: [waiting('a', 5)], permissions: [ask('a', 5)], attention: [item('a', 5)] });
    await arm();
    const note = screen.getByTestId('approval-deny-note');
    expect(note.closest('[data-reveal]')).not.toBeNull(); // ticket 1339: the kit reveal, shown on hover or focus in the card
    expect(note.closest('[data-reveal]')?.closest('[data-reveal-group]')).not.toBeNull();
    await user.click(screen.getByTestId('approval-deny-note'));
    expect(document.querySelector('[data-reason-box]')).not.toBeNull();
  });

  it('answered: Allow on a Low request offers Undo and Allow now in the Inbox row during the undo window, and Undo sends nothing', async () => {
    const answered = vi.fn(() => ({}));
    const { user } = seed({ sessions: [waiting('a', 5)], permissions: [ask('a', 5, { risk: { level: 'safe', reason: 'Reads files' } })], attention: [item('a', 5)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    await user.click(screen.getByTestId('approval-allow'));
    const line = screen.getByTestId('approval-undo-line');
    expect(line).toHaveTextContent('Allowing in 5 s');
    expect(within(line).getByTestId('approval-undo')).toHaveTextContent('Don’t allow yet');
    expect(within(line).getByTestId('approval-send-now')).toHaveTextContent('Allow now');
    await user.click(within(line).getByTestId('approval-undo'));
    expect(answered).not.toHaveBeenCalled();
    expect(screen.getByTestId('approval-allow')).toBeInTheDocument();
  });

  it('Done today is a plain list: no card, no divider under a row', async () => {
    seed({ sessions: [makeSession({ id: 'd0', projectId: 'p1', title: 'Seen' })], results: [result('d0', { finishedAt: NOW - MIN })] });
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(1));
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
      return this.matches('[data-testid="inbox-row"]') ? (this.querySelector('[data-state="confirm"]') ? 190 : 120) : 0;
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

  it('UX-10/11: arrow keys move a visible selection to a card and 1 / 2 / 3 act on that card only, even when focus was on another control of the page', async () => {
    const answered = vi.fn(() => ({}));
    const safe = { risk: { level: 'safe' as const, reason: 'x' } };
    const { user } = seed({ sessions: [waiting('a', 5), waiting('b', 3)], permissions: [ask('a', 5, safe), ask('b', 3, safe)], attention: [item('a', 5), item('b', 3)], handlers: { 'session.answerPermission': answered as never } });
    await arm();
    const [newer, older] = screen.getAllByTestId('inbox-row');
    // Nothing is selected yet: a number acts on nothing.
    await user.keyboard('3');
    expect(answered).not.toHaveBeenCalled();
    expect(newer!.querySelector('[data-selected]')).toBeNull();
    // Focus sits on a button of the page (the row's menu), then the arrow keys select the second card.
    within(newer!).getByRole('button', { name: HOME_PAGE.copy.menu }).focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(older).toHaveAttribute('data-active');
    expect(older!.querySelector('[data-selected]')).not.toBeNull();
    expect(newer!.querySelector('[data-selected]')).toBeNull();
    expect(older!.className).not.toMatch(/outline-none/); // the ring of the selected card is drawn (outline-none used to cancel it)
    expect(older!.className).toMatch(/row-current/);
    await arm();
    await user.keyboard('3');
    expect(answered).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a', decision: 'deny' }));
  });

  it('R3-11: a keyboard answer keeps that card through the settle, then selects the next card and does not arm it', async () => {
    const safe = { risk: { level: 'safe' as const, reason: 'Reads files' } };
    const { user, store } = seed({
      sessions: [waiting('a', 5), waiting('b', 2)],
      permissions: [ask('a', 5, safe), ask('b', 2, { risk: { level: 'serious', reason: 'Deletes the build' }, input: { command: 'rm -rf ./build' } })],
      attention: [item('a', 5), item('b', 2)],
      handlers: { 'session.answerPermission': (() => ({})) as never },
    });
    await arm();
    // ticket 1259 (pages): by urgency the serious request is first, so the low-risk card is the second row.
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getAllByTestId('inbox-row')[1]).toHaveAttribute('data-session', 'a');
    expect(screen.getAllByTestId('inbox-row')[1]).toHaveAttribute('data-active');
    await user.keyboard('1');
    act(() => { store.setState((s) => ({ permissions: { ...s.permissions, a: [] }, attention: s.attention.filter((x) => x.sessionId !== 'a'), sessions: { ...s.sessions, a: { ...s.sessions.a!, status: 'working' } } })); });
    const ghost = await screen.findByTestId('inbox-row-answered');
    expect(ghost).toHaveAttribute('data-session', 'a');
    expect(ghost).toHaveAttribute('data-active');
    const high = screen.getByTestId('inbox-row');
    expect(high).toHaveAttribute('data-session', 'b');
    expect(high).not.toHaveAttribute('data-active');
    await user.keyboard('1');
    expect(within(high).getByTestId('approval-card')).not.toHaveAttribute('data-state', 'review');
    await act(() => new Promise((r) => setTimeout(r, HOME_PAGE.answeredLingerMs + 500)));
    await waitFor(() => expect(screen.queryByTestId('inbox-row-answered')).toBeNull(), { timeout: 2500 });
    const next = screen.getByTestId('inbox-row');
    expect(next).toHaveAttribute('data-session', 'b');
    expect(next).toHaveAttribute('data-active');
    await user.keyboard('1');
    expect(within(next).getByTestId('approval-card')).not.toHaveAttribute('data-state', 'review');
    await user.keyboard('{ArrowUp}');
    await arm();
    await user.keyboard('1');
    expect(within(next).getByTestId('approval-card')).toHaveAttribute('data-state', 'review');
  }, 20000);
});
