import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { APPROVALS } from '#config';
import type { ChatResult } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeMessage, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { InboxPage } from './InboxPage';
import { finishedLine, needsAsk } from './inboxModel';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useLabsStore } from '../store/labs';
import { useObserverStore } from '../store/observerStore';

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
  it('1 the page is called Home and spans the full width (no centred column cap)', async () => {
    page({ sessions: [makeSession({ id: 'w', projectId: 'p1', status: 'working' })] });
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument();
    expect(screen.getByTestId('inbox-page')).toHaveAttribute('aria-label', 'Home');
    expect(document.querySelector('[data-page-column]')).toBeNull();
    expect(screen.getByTestId('home-list').closest('div[class*="w-full"]')).not.toBeNull();
  });

  it('2 three groups in a fixed order, each a plain header with its count', async () => {
    page({
      sessions: [waitingChat('n1'), makeSession({ id: 'w1', projectId: 'p1', status: 'working' }), makeSession({ id: 'd1', projectId: 'p1', title: 'Footer' })],
      permissions: [askOf('n1')], attention: [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'permission', since: NOW - 12 * MIN })], results: [result('d1')],
    });
    await waitFor(() => expect(screen.getByTestId('home-count-done')).toHaveTextContent('1'));
    const order = [...document.querySelectorAll('[data-testid^="home-head-"]')].map((h) => h.getAttribute('data-testid'));
    expect(order).toEqual(['home-head-needs', 'home-head-working', 'home-head-done']);
    expect(screen.getByTestId('home-head-needs')).toHaveTextContent('Needs you');
    expect(screen.getByTestId('home-head-done')).toHaveTextContent('Finished today');
    expect(screen.getByTestId('home-count-needs')).toHaveTextContent('1');
    expect(screen.getByTestId('home-count-working')).toHaveTextContent('1');
  });

  it('2 a Needs you row: what it asks in one line, project, chat, age; Answer is primary, Open is secondary; Answer opens the card', async () => {
    const { store } = page({ sessions: [waitingChat('n1')], permissions: [askOf('n1')], attention: [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'permission', since: NOW - 12 * MIN })] });
    const row = screen.getByTestId('home-needs-row');
    expect(within(row).getByTestId('home-ask')).toHaveTextContent('pnpm test');
    expect(row).toHaveTextContent('idx');
    expect(row).toHaveTextContent('Chat n1');
    expect(within(row).getByTestId('row-age')).toHaveTextContent('12m');
    expect(within(row).getByTestId('home-answer')).toHaveAttribute('data-variant', 'primary');
    expect(within(row).getByTestId('home-open')).toHaveAttribute('data-variant', 'secondary');
    expect(screen.queryByTestId('inbox-row')).toBeNull();
    fireEvent.click(within(row).getByTestId('home-answer'));
    expect(screen.getByTestId('inbox-row')).toBeInTheDocument();
    expect(within(row).getByTestId('home-answer')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(within(row).getByTestId('home-open'));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
  });

  it('2 a Working row: what it does now, project, agent and model as reported, time running, Open', () => {
    page({ sessions: [makeSession({ id: 'w1', projectId: 'p2', title: 'Run the checks', status: 'working', kind: 'claude', model: undefined, lastActivityAt: NOW - 4 * MIN })] });
    const row = screen.getByTestId('inbox-working-row');
    expect(within(row).getByTestId('row-chat')).toHaveTextContent('Run the checks');
    expect(row).toHaveTextContent('site');
    expect(within(row).getByTestId('row-agent')).toHaveTextContent(/Claude/);
    expect(within(row).getByTestId('row-elapsed')).toHaveTextContent(/^4m/);
    expect(within(row).getByTestId('home-open')).toBeInTheDocument();
  });

  it('2 Finished today lists today\'s results (long runs included): the one-line outcome, project, when; Review only where a review exists', async () => {
    page({
      sessions: [makeSession({ id: 'd1', projectId: 'p1', title: 'Footer' }), makeSession({ id: 'd2', projectId: 'p2', title: 'Icons' })],
      results: [result('d1', { workedMs: 20 * MIN }), result('d2', { files: { count: 0, add: 0, del: 0, list: [], diff: false }, summaryId: null, spokenSummary: 'Moved the icons to one set.', finishedAt: NOW - 6 * 60 * MIN })],
    });
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(2));
    const [a, b] = screen.getAllByTestId('inbox-done-row');
    expect(within(a!).getByTestId('row-outcome')).toHaveTextContent('Spacing fixed in the footer.');
    expect(within(a!).getByTestId('row-review')).toBeInTheDocument();
    expect(within(b!).queryByTestId('row-review')).toBeNull();
    expect(b).toHaveTextContent('site');
    expect(screen.queryByTestId('inbox-extra')).toBeNull();
  });

  it('2 an empty group is one quiet line with no icon over it', () => {
    page({ sessions: [makeSession({ id: 'w1', projectId: 'p1', status: 'working' })] });
    for (const [id, text] of [['needs', L.emptyNeeds], ['done', L.emptyDone]] as const) {
      const line = screen.getByTestId(`inbox-empty-${id}`);
      expect(line).toHaveTextContent(text);
      expect(line.querySelector('svg')).toBeNull();
    }
  });
});

describe('IDX-1602 Home: links and the limit line', () => {
  it('3 Unsaved work and My tickets are one-line links, not folds', () => {
    const card = { projectId: 'p2', description: null, descriptionSource: null, stack: [], monorepo: false, git: true, remote: null, branch: 'main', dirty: 3, unpushed: 0, chats: 0, lastActivityAt: NOW - 120 * 86_400_000, lastActivitySource: 'commit', state: 'dormant', unsaved: true, unsavedReasons: ['dirty'], suggestArchive: false, folderMissing: false, sampled: false, computedAt: NOW };
    renderWithIdx(<InboxPage />, { client: createFakeHost({ 'session.results': () => [] }), state: { connection: 'open', projects: P, windowProjectIds: ['p1'], view: 'home', projectCards: { p2: card as never }, sessions: { t: makeSession({ id: 't', projectId: 'p1', labels: { ticket: 'IDX-9' }, lastActivityAt: NOW - MIN }) } } });
    expect(screen.getByTestId('home-link-unsaved')).toHaveTextContent('1 project has unsaved work');
    expect(screen.getByTestId('home-link-tickets')).toHaveTextContent('1 ticket in your chats');
    expect(screen.getByTestId('home-links').querySelector('[aria-expanded]')).toBeNull();
  });

  it('4 the limit line is absent when no account is near its limit', () => {
    page({ sessions: [makeSession({ id: 'w1', projectId: 'p1', status: 'working' })] });
    expect(screen.queryByTestId('inbox-limits-line')).toBeNull();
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

  it('a review update is a line in Finished today with its own word and a Review action that opens the owner chat; the count includes it', async () => {
    lab(true);
    const owner = makeSession({ id: 'o1', projectId: 'p1', title: 'Footer work', status: 'idle' });
    const { store } = renderWithIdx(<InboxPage />, { client: host([update('i1', 'o1'), update('i2', null, 'done')]), state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { o1: owner }, view: 'home' } });
    const row = await screen.findByTestId('home-ready-row');
    expect(row).toHaveAttribute('data-item', 'i1');
    expect(within(row).getByTestId('row-ready-word')).toHaveTextContent('Ready for review');
    expect(within(row).getByTestId('row-outcome')).toHaveTextContent('Item i1');
    expect(screen.getAllByTestId('home-ready-row')).toHaveLength(1); // only a review update, never done or needs-you ones
    expect(screen.getByTestId('home-count-done')).toHaveTextContent('1');
    fireEvent.click(within(row).getByTestId('row-review'));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
    lab(false);
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });
  it('a chat that already has its own Finished today row is not listed twice, and the switch Off asks nothing', async () => {
    lab(true);
    const owner = makeSession({ id: 'o1', projectId: 'p1', title: 'Footer work', status: 'idle' });
    const c = host([update('i1', 'o1')], [result('o1')]);
    renderWithIdx(<InboxPage />, { client: c, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { o1: owner }, view: 'home' } });
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(1));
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
  it('a Working row names its chat first, then the step', async () => {
    const { store } = page({ sessions: [makeSession({ id: 'w1', projectId: 'p1', title: 'Footer work', status: 'working' })] });
    act(() => store.setState({ messages: { w1: [makeMessage({ id: 'a1', sessionId: 'w1', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'pnpm test', description: 'Run the layout checks' } }] })] }, messagesLoad: { w1: { status: 'ready', error: null } } }));
    const row = screen.getByTestId('inbox-working-row');
    expect(within(row).getByTestId('row-chat')).toHaveTextContent('Footer work');
    await waitFor(() => expect(within(row).getByTestId('row-step')).toBeInTheDocument(), { timeout: 3000 });
    expect(row.textContent!.indexOf('Footer work')).toBeLessThan(row.textContent!.indexOf(within(row).getByTestId('row-step').textContent!));
  });

  it('a stuck chat says Stuck on its Working row', () => {
    useObserverStore.setState({ byChat: { w1: [{ sessionId: 'w1', rule: 'stuck', from: NOW - 14 * MIN, since: NOW - 4 * MIN, text: 'No word for 14m' } as never] }, list: [] });
    page({ sessions: [makeSession({ id: 'w1', projectId: 'p1', title: 'Long job', status: 'working' })] });
    expect(within(screen.getByTestId('inbox-working-row')).getByRole('img', { name: /Stuck/ })).toBeInTheDocument();
    useObserverStore.setState({ byChat: {}, list: [] });
  });

  it('a chat that finishes while the pointer rests on the page is shown, without moving the rows above', async () => {
    const chats = Array.from({ length: 6 }, (_, i) => makeSession({ id: `d${i}`, projectId: 'p1', title: `Done ${i}`, status: i === 5 ? 'working' : 'idle' }));
    const results = chats.slice(0, 5).map((c, i) => result(c.id, { finishedAt: NOW - (i + 1) * MIN }));
    const client = createFakeHost({ 'session.results': () => [...results] });
    const { store } = renderWithIdx(<InboxPage />, { client, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: Object.fromEntries(chats.map((c) => [c.id, c])), view: 'home' } });
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row')).toHaveLength(5));
    fireEvent.pointerEnter(screen.getByTestId('inbox-page'));
    const before = screen.getAllByTestId('inbox-done-row').map((r) => r.dataset.session);
    results.unshift(result('d5', { finishedAt: NOW }));
    act(() => store.setState({ sessions: { ...store.getState().sessions, d5: { ...chats[5]!, status: 'idle' } } }));
    await waitFor(() => expect(screen.getAllByTestId('inbox-done-row').map((r) => r.dataset.session)).toEqual([...before, 'd5']), { timeout: 4000 });
  });

  it('answering a question names the answer, not Allowed', async () => {
    const q = askOf('n1', { tool: 'AskUserQuestion', input: { questions: [{ question: 'Which project?', header: 'P', options: [{ label: 'This one', description: '' }, { label: 'A different project', description: '' }] }] }, risk: undefined });
    const { store } = page({ sessions: [waitingChat('n1')], permissions: [q], attention: [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'question', since: NOW - MIN })] });
    fireEvent.click(screen.getByTestId('home-answer'));
    await new Promise((r) => setTimeout(r, APPROVALS.armMs + 100));
    fireEvent.click(screen.getAllByTestId('inbox-option')[1]!);
    act(() => store.setState({ permissions: {}, attention: [], sessions: { n1: { ...waitingChat('n1'), status: 'working' } } }));
    const ghost = await screen.findByTestId('inbox-row-answered');
    expect(ghost).toHaveTextContent('Answered: A different project');
    expect(ghost).not.toHaveTextContent(HOME_PAGE.copy.allowed);
  });

  it('an answer the host did not take is never shown as answered, even when the request then goes away', async () => {
    const q = askOf('n1', { tool: 'AskUserQuestion', input: { questions: [{ question: 'Which project?', header: 'P', options: [{ label: 'This one', description: '' }, { label: 'A different project', description: '' }] }] }, risk: undefined });
    const attention = [makeAttention({ sessionId: 'n1', projectId: 'p1', kind: 'question', since: NOW - MIN })];
    const client = createFakeHost({ 'session.results': () => [], 'session.answerPermission': () => { throw new Error('Unknown permission'); } });
    const { store } = renderWithIdx(<InboxPage />, { client, state: { connection: 'open', projects: P, windowProjectIds: ['p1'], sessions: { n1: waitingChat('n1'), w: makeSession({ id: 'w', projectId: 'p1', status: 'working' }) }, permissions: { n1: [q] }, attention, view: 'home' } });
    fireEvent.click(screen.getByTestId('home-answer'));
    await new Promise((r) => setTimeout(r, APPROVALS.armMs + 100));
    fireEvent.click(screen.getAllByTestId('inbox-option')[1]!);
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(true));
    // The card stays: the request is still waiting.
    expect(screen.getByTestId('home-needs-row')).toBeInTheDocument();
    act(() => store.setState((st) => ({ permissions: {}, attention: [], sessions: { ...st.sessions, n1: { ...waitingChat('n1'), status: 'idle' } } })));
    await waitFor(() => expect(screen.queryByTestId('home-needs-row')).toBeNull());
    expect(screen.queryByTestId('inbox-row-answered')).toBeNull();
  });
});
