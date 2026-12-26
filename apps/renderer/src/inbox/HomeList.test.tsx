import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { WORDS } from '#config';
import type { ChatResult } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { InboxPage } from './InboxPage';
import { finishedLine, needsAsk } from './inboxModel';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useLabsStore } from '../store/labs';

/** IDX-1602 part A: Home is one list in three groups (Needs you, Working, Finished today). */

const NOW = Date.now();
const MIN = 60_000;
const P = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', quick: false }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', path: '/code/site', quick: false }) };
const L = HOME_PAGE.copy.list;
const result = (sessionId: string, o: Partial<ChatResult> = {}): ChatResult => ({
  sessionId, projectId: 'p1', replyId: 'r1', summaryId: `sum-${sessionId}`, spokenSummary: 'Spacing fixed in the footer. Then checked.', finishedAt: NOW - 5 * MIN, outcome: 'done',
  files: { count: 3, add: 12, del: 2, list: [], diff: true }, workedMs: 60_000, steps: 4, ...o,
} as ChatResult);

function page(o: { sessions?: ReturnType<typeof makeSession>[]; permissions?: ReturnType<typeof makePermission>[]; attention?: ReturnType<typeof makeAttention>[]; results?: ChatResult[] } = {}) {
  const perms: Record<string, ReturnType<typeof makePermission>[]> = {};
  for (const p of o.permissions ?? []) (perms[p.sessionId] ??= []).push(p);
  return renderWithIdx(<InboxPage />, {
    client: createFakeHost({ 'session.results': () => o.results ?? [] }),
    state: { connection: 'open', projects: P, windowProjectIds: ['p1', 'p2'], sessions: Object.fromEntries((o.sessions ?? []).map((s) => [s.id, s])), permissions: perms, attention: o.attention ?? [], view: 'home' },
  });
}
const waitingChat = (id: string, project = 'p1') => makeSession({ id, projectId: project, title: `Chat ${id}`, status: 'needs_you', lastActivityAt: NOW - 12 * MIN, createdAt: NOW - 40 * MIN });
const askOf = (id: string, o = {}) => makePermission({ id: `perm-${id}`, sessionId: id, ts: NOW - 12 * MIN, input: { command: 'pnpm test' }, risk: { level: 'caution', reason: 'Runs a script' }, ...o });

describe('IDX-1602 Home: title and the three groups', () => {
  it('1 the page is called Inbox', async () => {
    page({ sessions: [waitingChat('n1')], permissions: [askOf('n1')] });
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeInTheDocument();
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('aria-label', 'Inbox');
  });

  it('2 the groups in a fixed order, each a plain header with its count; the reviewed ones stand behind a word', async () => {
    page({
      sessions: [waitingChat('n1'), makeSession({ id: 'w1', projectId: 'p1', status: 'working' }), makeSession({ id: 'd1', projectId: 'p1', title: 'Footer' })],
      permissions: [askOf('n1')], attention: [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'permission', since: NOW - 12 * MIN })], results: [result('d1')],
    });
    fireEvent.click(await screen.findByTestId('home-link-reviewed'));
    expect(screen.getByTestId('home-count-done')).toHaveTextContent('1');
    const order = [...document.querySelectorAll('[data-testid^="home-head-"]')].map((h) => h.getAttribute('data-testid'));
    expect(order).toEqual(['home-head-needs', 'home-head-working', 'home-head-done']);
    expect(screen.getByTestId('home-head-needs')).toHaveTextContent('Needs you');
    expect(screen.getByTestId('home-head-done')).toHaveTextContent(WORDS.inbox.reviewedToday);
    expect(screen.getByTestId('home-count-needs')).toHaveTextContent('1');
    expect(screen.getByTestId('home-count-working')).toHaveTextContent('1');
  });

  it('2 a Needs you row: what it asks in one line, project, chat, age; a short command is answered on the line; a click opens the chat', async () => {
    const { store } = page({ sessions: [waitingChat('n1')], permissions: [askOf('n1')], attention: [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'permission', since: NOW - 12 * MIN })] });
    const row = screen.getByTestId('home-needs-row');
    expect(within(row).getByTestId('home-ask')).toHaveTextContent('pnpm test');
    expect(row).toHaveTextContent('idx');
    expect(row).toHaveTextContent('Chat n1');
    expect(within(row).getByTestId('row-age')).toHaveTextContent('12 min');
    expect(within(row).getByTestId('approval-allow')).toHaveAttribute('data-variant', 'secondary');
    expect(within(row).getByTestId('approval-deny')).toHaveAttribute('data-variant', 'secondary');
    fireEvent.click(within(row).getByTestId('row-title'));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
  });


  it('2 Reviewed today lists today\'s results (long runs included): project and the one-line outcome', async () => {
    page({
      sessions: [makeSession({ id: 'd1', projectId: 'p1', title: 'Footer' }), makeSession({ id: 'd2', projectId: 'p2', title: 'Icons' })],
      results: [result('d1', { workedMs: 20 * MIN }), result('d2', { files: { count: 0, add: 0, del: 0, list: [], diff: false }, summaryId: null, spokenSummary: 'Moved the icons to one set.', finishedAt: NOW - 6 * 60 * MIN })],
    });
    fireEvent.click(await screen.findByTestId('home-link-reviewed'));
    const [a, b] = screen.getAllByTestId('inbox-done-row');
    expect(within(a!).getByTestId('row-outcome')).toHaveTextContent('idx · Spacing fixed in the footer.');
    expect(b).toHaveTextContent('site · Moved the icons to one set.');
    expect(screen.queryByTestId('inbox-extra')).toBeNull();
  });

});

describe('IDX-1602 Home: the words of a row (pure)', () => {
  it('needsAsk says the command, the question, or what kind of wait it is', () => {
    const w = (requests: unknown[], cause = 'permission') => ({ requests, cause, attention: undefined, sessionId: 's' }) as never;
    expect(needsAsk(w([askOf('s')]), 'tool', null)).toBe('pnpm test');
    expect(needsAsk(w([]), 'plan', null)).toBe(L.askPlan);
    expect(needsAsk(w([]), 'loading', null)).toBe(L.askLoading);
    expect(needsAsk(w([], 'error'), 'error', 'Out of credit')).toBe('Out of credit');
    expect(needsAsk(w([], 'error'), 'error', '')).toBe(L.askFailed);
    expect(needsAsk(w([]), 'terminal', null)).toBe(L.askTerminal);
  });
  it('finishedLine is the first sentence, else a plain no-answer line', () => {
    expect(finishedLine({ spokenSummary: 'Did it. More.', outcome: 'done' })).toBe('Did it.');
    expect(finishedLine({ spokenSummary: null, outcome: 'done' })).toBe(L.noSummary);
    expect(finishedLine({ spokenSummary: null, outcome: 'failed' })).toBe(HOME_PAGE.copy.failedLine);
  });
});

describe('ticket 1602: Ready for review (a work item whose owner chat finished its turn)', () => {
  const lab = (on: boolean) => useLabsStore.setState({ snapshot: { features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: on ? ('on' as const) : ('off' as const), projects: [], cap: null }] }, load: 'ready' });
  const update = (itemId: string, sessionId: string | null, kind: 'review' | 'done' | 'needs_you' = 'review') => ({ id: `u-${itemId}`, itemId, title: `Item ${itemId}`, kind, at: NOW - 20 * MIN, projectId: 'p1', sessionId });
  const host = (updates: ReturnType<typeof update>[], results: ChatResult[] = []) => createFakeHost({ 'session.results': () => results, 'work.updates': () => ({ asOf: NOW, groups: [{ from: NOW, to: NOW, updates }] }), 'work.countsByProject': () => [] });

  it('a review update is a row in To review that opens the owner chat; the count includes it', async () => {
    lab(true);
    const owner = makeSession({ id: 'o1', projectId: 'p1', title: 'Footer work', status: 'idle' });
    const { store } = renderWithIdx(<InboxPage />, { client: host([update('i1', 'o1'), update('i2', null, 'done')]), state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { o1: owner }, view: 'home' } });
    const row = await screen.findByTestId('home-ready-row');
    expect(row).toHaveAttribute('data-item', 'i1');
    expect(within(row).getByTestId('row-outcome')).toHaveTextContent('Item i1');
    expect(screen.getAllByTestId('home-ready-row')).toHaveLength(1); // only a review update, never done or needs-you ones
    expect(screen.getByTestId('home-count-review')).toHaveTextContent('1');
    fireEvent.click(within(row).getByTestId('row-open'));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
    lab(false);
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });
  it('a chat already among the day\'s reviewed ones is not listed twice, and the switch Off asks nothing', async () => {
    lab(true);
    const owner = makeSession({ id: 'o1', projectId: 'p1', title: 'Footer work', status: 'idle' });
    const c = host([update('i1', 'o1')], [result('o1')]);
    renderWithIdx(<InboxPage />, { client: c, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { o1: owner }, view: 'home' } });
    expect(await screen.findByTestId('home-link-reviewed')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('home-ready-row')).toBeNull());
    expect(screen.queryByTestId('home-ready-row')).toBeNull();
    lab(false);
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });
  it('with the work list switch off no review line is asked for', async () => {
    lab(false);
    const c = host([update('i1', null)]);
    renderWithIdx(<InboxPage />, { client: c, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { x: makeSession({ id: 'x', projectId: 'p1', status: 'working' }) }, view: 'home' } });
    await act(async () => { await Promise.resolve(); });
    expect(c.calls.some((x) => x.method === 'work.updates')).toBe(false);
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });
});

describe('ticket 1871 Home: small faults', () => {



  it('an answer the host did not take is never shown as answered, even when the request then goes away', async () => {
    const attention = [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'permission', since: NOW - MIN })];
    const client = createFakeHost({ 'session.results': () => [], 'session.answerPermission': () => { throw new Error('Unknown permission'); } });
    const { store } = renderWithIdx(<InboxPage />, { client, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { n1: waitingChat('n1'), w: makeSession({ id: 'w', projectId: 'p1', status: 'working' }) }, permissions: { n1: [askOf('n1')] }, attention, view: 'home' } });
    fireEvent.click(screen.getByTestId('approval-deny'), { detail: 1 });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(true));
    // The row stays: the request is still waiting.
    expect(screen.getByTestId('home-needs-row')).toBeInTheDocument();
    act(() => store.setState((st) => ({ permissions: {}, attention: [], sessions: { ...st.sessions, n1: { ...waitingChat('n1'), status: 'idle' } } })));
    await waitFor(() => expect(screen.queryByTestId('home-needs-row')).toBeNull());
    expect(screen.queryByTestId('inbox-row-answered')).toBeNull();
  });
});
