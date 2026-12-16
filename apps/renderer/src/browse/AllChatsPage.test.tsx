import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MASTER_CHAT } from '#config';
import { useLabsStore } from '../store/labs';
import type { WorkRow } from './workView';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import type { RecallHit } from '../host/rpc';
import { AllChatsPage } from './AllChatsPage';
import { useOutsideIndex } from './outside';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }),
  p2: makeProject({ id: 'p2', name: 'billing', kind: 'repo', path: '/code/billing' }),
};
const sessions = Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
  const id = `c${i}`;
  return [id, makeSession({ id, projectId: i % 2 ? 'p2' : 'p1', title: `Chat number ${i}`, titleSource: 'user', lastEventAt: now - i * 60_000, lastActivityAt: now - i * 60_000, createdAt: now - i * 60_000 - 1,
    ...(i === 3 ? { status: 'working' as const } : {}), ...(i === 5 ? { pinned: true } : {}), ...(i === 2 ? { preview: 'rewrote the ranking notes' } : {}) })];
}));
const state = { ...ready, projects, sessions, view: 'chats' as const, chatsFor: null, attention: [makeAttention({ sessionId: 'c7', projectId: 'p2', kind: 'permission', since: now })] };
const hit = (id: string, over: Partial<RecallHit> = {}): RecallHit => ({
  id, cli: 'claude', nativeId: `n-${id}`, title: `Outside ${id}`, folder: '/code/idx', startedAt: now - 9e6, updatedAt: now - 30 * 60_000 - Number(id) * 1000, agent: false,
  seq: 0, role: 'user', snippet: 'x', matches: [], hits: 0, ts: 0, repeats: [], ...over,
});
const status = { enabled: true, state: 'ready' as const, chats: 3, messages: 30, bytes: 1, lastPassAt: now, unreadable: [] };
const outsideHost = (rows: RecallHit[]) => createFakeHost({ 'recall.status': () => status, 'recall.counts': () => ({ known: true, folders: [{ folder: '/code/idx', chats: rows.length, lastActivityAt: now }] }), 'recall.recent': () => rows } as never);
const list = () => screen.getByRole('listbox', { name: 'All chats' });
const shown = () => [...list().querySelectorAll('[data-all-chat]')].map((e) => e.getAttribute('data-all-chat'));

describe('ticket 1580 All chats page', () => {
  it('is a page in the main area: every chat newest first, a scope line, filters with counts', async () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    const { user } = renderWithIdx(<AllChatsPage />, { state });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('Every project · 12 chats');
    expect(shown().slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    expect(screen.getByTestId('all-chats-showing')).toHaveTextContent('Showing 12 of 12 · newest first');
    expect(screen.getByTestId('all-chats-filter-needsYou')).toHaveTextContent('1');
    await user.click(screen.getByTestId('all-chats-filter-pinned'));
    expect(shown()).toEqual(['c5']);
    await user.click(screen.getByTestId('all-chats-filter-needsYou'));
    expect(shown()).toEqual(['c7']);
  });
  it('IDX-1711: every project page names each chat\'s project; a project\'s own page leaves the column out', () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    const { unmount } = renderWithIdx(<AllChatsPage />, { state: { ...state, windowProjectIds: ['p1'] } });
    const row = (id: string) => list().querySelector<HTMLElement>(`[data-all-chat="${id}"]`)!;
    expect(within(row('c1')).getByTestId('all-chats-project')).toHaveTextContent('billing');
    expect(within(row('c0')).getByTestId('all-chats-project')).toHaveTextContent('idx');
    unmount();
    renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p1' } });
    expect(screen.queryAllByTestId('all-chats-project')).toHaveLength(0);
  });
  it('shows the one line of what a chat did under its title, and none when there is none', () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    renderWithIdx(<AllChatsPage />, { state });
    expect(list().querySelector('[data-all-chat="c2"] [data-chat-summary]')).toHaveTextContent('rewrote the ranking notes');
    expect(list().querySelector('[data-all-chat="c1"] [data-chat-summary]')).toBeNull();
  });
  it('is scoped to one project when asked, and says so', () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p2' } });
    expect(shown().every((id) => Number(id!.slice(1)) % 2 === 1)).toBe(true);
    expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('billing · 6 chats');
  });
  it('lists chats started outside the app, marked, in the same newest-first order; the Outside filter shows only them; Pin is offered only for app chats', async () => {
    useOutsideIndex.setState({ on: null, ready: false, byFolder: new Map(), total: 0, askedAt: 0 });
    const { user } = renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p1' }, client: outsideHost([hit('1'), hit('2')]) });
    await waitFor(() => expect(shown()).toContain('outside:1'));
    expect(list().querySelector('[data-all-chat="outside:1"]')).toHaveAttribute('data-kind', 'outside');
    expect(within(list().querySelector('[data-all-chat="outside:1"]') as HTMLElement).getByText('Outside')).toBeInTheDocument();
    expect(list().querySelector('[data-all-chat="outside:1"] [data-testid="all-chats-pin"]')).toBeNull();
    expect(list().querySelector('[data-all-chat="c0"] [data-testid="all-chats-pin"]')).not.toBeNull();
    await waitFor(() => expect(screen.getByTestId('all-chats-filter-outside')).toHaveTextContent('2'));
    await user.click(screen.getByTestId('all-chats-filter-outside'));
    expect(shown()).toEqual(['outside:1', 'outside:2']);
  });
  it('with the whole-Mac list off it lists the app chats and says how to turn the rest on', async () => {
    useOutsideIndex.setState({ on: null, ready: false, byFolder: new Map(), total: 0, askedAt: 0 });
    renderWithIdx(<AllChatsPage />, { state, client: createFakeHost({ 'recall.status': () => ({ ...status, enabled: false, state: 'off' }) } as never) });
    expect(await screen.findByTestId('all-chats-outside-off')).toHaveTextContent('Settings');
    expect(shown()).toHaveLength(12);
  });
  it('Pin to sidebar pins the chat; search narrows by title; ↵ opens the highlighted chat', async () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    const { user, store } = renderWithIdx(<AllChatsPage />, { state });
    await user.click(within(list().querySelector('[data-all-chat="c1"]') as HTMLElement).getByTestId('all-chats-pin'));
    await waitFor(() => expect(store.getState().sessions['c1']?.pinned).toBe(true));
    await user.type(screen.getByRole('searchbox'), 'number 4');
    expect(shown()).toEqual(['c4']);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });
  it('a project with 250 chats is virtualised: not every row is in the document', () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`m${i}`, makeSession({ id: `m${i}`, projectId: 'p1', title: `Row ${i}`, lastEventAt: now - i * 1000, lastActivityAt: now - i * 1000, createdAt: now - i * 1000 - 1 })]));
    renderWithIdx(<AllChatsPage />, { state: { ...state, sessions: many, attention: [] } });
    expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('250 chats');
    expect(shown().length).toBeLessThan(100);
  });
});

const labRow = (st: 'on' | 'off') => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.86', ships: 'on' as const, limited: { kind: 'projects' as const }, state: st, projects: [], cap: null }] });
const ref = (sessionId: string, role: 'owner' | 'helper' = 'owner') => ({ sessionId, role, addedAt: now, missing: false, title: null, state: 'idle' as const });
const item = (id: string, title: string, chats: ReturnType<typeof ref>[], over: Partial<WorkRow> = {}): WorkRow => ({
  id, title, projectId: 'p1', state: 'working', closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null, onList: true, running: { helpers: 0, jobs: 0 }, newReply: false, createdAt: now, updatedAt: now, closedAt: null,
  createdBy: 'person', owner: null, chats, lastActivityAt: now, did: null, needs: null, ...over,
});
const rows = (): WorkRow[] => [
  item('11111111-1111-4111-8111-000000000001', 'Calm sidebar', [ref('c0'), ref('c2', 'helper')], { priority: 'high', ticket: 'IDX-101' }),
  item('11111111-1111-4111-8111-000000000002', 'Landing page', [ref('c1')]),
];
const workHost = (list: () => WorkRow[] = rows) => createFakeHost({
  'work.list': () => list(), 'work.counts': () => ({ open: 2, needsYou: 1, done: 0 }),
  'work.update': (p: never) => ({ ...rows()[0]!, ...(p as object) }) as never,
  'work.create': () => rows()[0]!,
} as never);
const noOutside = () => useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
const cell = (id: string, col: string) => list().querySelector(`[data-all-chat="${id}"] [data-col="${col}"]`) as HTMLElement;
const groups = () => [...list().querySelectorAll('[data-work-group]')].map((e) => e.textContent);

describe('IDX-1587 Work view on the All chats page', () => {
  afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); try { localStorage.removeItem(MASTER_CHAT.workView.viewKey); } catch { /* none */ } });

  it('with the Lab off there is no switch, no Priority or Ticket column and no work call', () => {
    noOutside();
    useLabsStore.setState({ snapshot: labRow('off'), load: 'ready' });
    const client = workHost();
    renderWithIdx(<AllChatsPage />, { state, client });
    expect(screen.queryByRole('radio', { name: 'Work' })).toBeNull();
    expect(list().querySelector('[data-col="priority"]')).toBeNull();
    expect(client.calls.filter((c) => String(c.method).startsWith('work.'))).toHaveLength(0);
    expect(shown()).toHaveLength(12);
  });

  it('Chats view: Priority and Ticket come from the linked work item, one empty mark (an em dash, IDX-1617) when a chat has none', async () => {
    noOutside();
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    renderWithIdx(<AllChatsPage />, { state, client: workHost() });
    await waitFor(() => expect(cell('c0', 'priority')).toHaveTextContent('High'));
    expect(cell('c0', 'ticket')).toHaveTextContent('IDX-101');
    expect(cell('c2', 'priority')).toHaveTextContent('High');
    expect(cell('c1', 'priority')).toHaveTextContent('Normal');
    expect(cell('c1', 'ticket')).toHaveTextContent('\u2014');
    expect(cell('c4', 'priority')).toHaveTextContent('\u2014');
    expect(cell('c4', 'ticket')).toHaveTextContent('\u2014');
    expect(cell('c4', 'priority').querySelector('button')).toBeNull();
  });

  it('Work view: rows under one plain group row per thread, a last group for chats on no list; groups are not folds', async () => {
    noOutside();
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    const { user, client } = renderWithIdx(<AllChatsPage />, { state, client: workHost() });
    await waitFor(() => expect(cell('c0', 'priority')).toHaveTextContent('High'));
    await user.click(screen.getByRole('radio', { name: 'Work' }));
    expect(groups()).toEqual(['Calm sidebar2 chats', 'Landing page1 chat', 'Not on the work list9 chats']);
    expect(list().querySelector('[data-work-group] button, [data-work-group][aria-expanded]')).toBeNull();
    const order = [...list().querySelectorAll('[data-all-chat], [data-work-group]')].map((e) => e.getAttribute('data-all-chat') ?? 'G');
    expect(order.slice(0, 5)).toEqual(['G', 'c0', 'c2', 'G', 'c1']);
    expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('2 open \u00b7 1 need you');
    expect(client.calls.some((c) => c.method === 'work.counts')).toBe(true);
    expect(localStorage.getItem(MASTER_CHAT.workView.viewKey)).toBe('work');
  });

  it('keeps the choice, and arrow keys skip group rows', async () => {
    noOutside();
    localStorage.setItem(MASTER_CHAT.workView.viewKey, 'work');
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    const { user } = renderWithIdx(<AllChatsPage />, { state, client: workHost() });
    await waitFor(() => expect(groups().length).toBe(3));
    await user.click(screen.getByRole('searchbox'));
    const active = () => [...list().querySelectorAll('[data-active]')].map((e) => e.getAttribute('data-all-chat'));
    expect(active()).toEqual(['c0']);
    await user.keyboard('{ArrowDown}');
    expect(active()).toEqual(['c2']);
    await user.keyboard('{ArrowDown}');
    expect(active()).toEqual(['c1']);
  });

  it('a Priority click offers High, Normal, Low and writes the choice as the person\'s', async () => {
    noOutside();
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    const { user, client } = renderWithIdx(<AllChatsPage />, { state, client: workHost() });
    await waitFor(() => expect(cell('c0', 'priority')).toHaveTextContent('High'));
    await user.click(within(cell('c0', 'priority')).getByTestId('work-priority'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Low' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'work.update')?.params).toEqual({ id: '11111111-1111-4111-8111-000000000001', priority: 'low', by: 'person' }));
  });

  it('a chat on no list offers Add to work list, which creates an item it owns', async () => {
    noOutside();
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    const { user, client } = renderWithIdx(<AllChatsPage />, { state, client: workHost() });
    await waitFor(() => expect(cell('c0', 'priority')).toHaveTextContent('High'));
    await user.click(within(list().querySelector('[data-all-chat="c4"]') as HTMLElement).getByRole('button', { name: /Chat actions/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Add to work list' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'work.create')?.params).toEqual({ title: 'Chat number 4', projectId: 'p1', ownerChatId: 'c4', by: 'person' }));
    await user.click(within(list().querySelector('[data-all-chat="c0"]') as HTMLElement).getByRole('button', { name: /Chat actions/ }));
    expect(screen.queryByRole('menuitem', { name: 'Add to work list' })).toBeNull();
  });

  it('search and the filters work in the Work view', async () => {
    noOutside();
    localStorage.setItem(MASTER_CHAT.workView.viewKey, 'work');
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    const { user } = renderWithIdx(<AllChatsPage />, { state, client: workHost() });
    await waitFor(() => expect(groups().length).toBe(3));
    await user.type(screen.getByRole('searchbox'), 'number 2');
    expect(shown()).toEqual(['c2']);
    expect(groups()).toEqual(['Calm sidebar1 chat']);
    await user.clear(screen.getByRole('searchbox'));
    await user.click(screen.getByTestId('all-chats-filter-needsYou'));
    expect(shown()).toEqual(['c7']);
    expect(groups()).toEqual(['Not on the work list1 chat']);
  });

  it('follows work.changed without a reload', async () => {
    noOutside();
    useLabsStore.setState({ snapshot: labRow('on'), load: 'ready' });
    let data = rows();
    const { client } = renderWithIdx(<AllChatsPage />, { state, client: workHost(() => data) });
    await waitFor(() => expect(cell('c1', 'priority')).toHaveTextContent('Normal'));
    data = [data[0]!, { ...data[1]!, priority: 'low', ticket: 'IDX-9' }];
    client.emit('work.changed', { itemIds: [data[1]!.id], at: now });
    await waitFor(() => expect(cell('c1', 'priority')).toHaveTextContent('Low'));
    expect(cell('c1', 'ticket')).toHaveTextContent('IDX-9');
  });
});

describe('ticket 1790 All chats: one line per chat, groups, preview at wide widths', () => {
  const startOfToday = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime();
  const mk = (id: string, lastActivityAt: number, over: Record<string, unknown> = {}) => makeSession({ id, projectId: 'p1', title: `Title ${id}`, titleSource: 'user', lastEventAt: lastActivityAt, lastActivityAt, createdAt: lastActivityAt - 1, ...over });
  const dated = { ...state, attention: [], sessions: {
    t1: mk('t1', now - 1000, { preview: 'compared the two prices' }),
    t2: mk('t2', now - 2000),
    y1: mk('y1', startOfToday - 3_600_000),
    o1: mk('o1', startOfToday - 30 * 86_400_000),
  } };
  const width = (w: number) => Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => w });
  afterEach(() => { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });

  it('groups chats under Today / Yesterday / Older by last activity, one line each', () => {
    noOutside();
    renderWithIdx(<AllChatsPage />, { state: dated });
    expect(groups()).toEqual(['Today2 chats', 'Yesterday1 chat', 'Older1 chat']);
    expect(shown()).toEqual(['t1', 't2', 'y1', 'o1']);
    const row = list().querySelector<HTMLElement>('[data-all-chat="t1"]')!;
    expect(row.querySelector('[data-chat-line]')).toHaveTextContent('Title t1');
    expect(within(row).getByText('compared the two prices').closest('[data-chat-line]')).not.toBeNull();
  });
  it('the preview pane shows only on a wide page', async () => {
    noOutside();
    width(1200);
    const { unmount } = renderWithIdx(<AllChatsPage />, { state: dated });
    expect(screen.queryByTestId('all-chats-preview')).toBeNull();
    unmount();
    width(1800);
    renderWithIdx(<AllChatsPage />, { state: dated });
    const pane = await screen.findByTestId('all-chats-preview');
    expect(pane).toHaveAttribute('data-preview-chat', 't1');
    expect(screen.getByTestId('all-chats-preview-summary')).toHaveTextContent('compared the two prices');
  });
  it('Up / Down move over chats (headings skipped), the preview follows, Enter opens', async () => {
    noOutside();
    width(1800);
    const { user, store } = renderWithIdx(<AllChatsPage />, { state: dated });
    await screen.findByTestId('all-chats-preview');
    const search = screen.getByRole('searchbox');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByTestId('all-chats-preview')).toHaveAttribute('data-preview-chat', 'y1'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });
});

describe('ticket 1790 All chats: one line per chat, groups, preview at wide widths', () => {
  const startOfToday = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime();
  const mk = (id: string, lastActivityAt: number, over: Record<string, unknown> = {}) => makeSession({ id, projectId: 'p1', title: `Title ${id}`, titleSource: 'user', lastEventAt: lastActivityAt, lastActivityAt, createdAt: lastActivityAt - 1, ...over });
  const dated = { ...state, attention: [], sessions: {
    t1: mk('t1', now - 1000, { preview: 'compared the two prices' }),
    t2: mk('t2', now - 2000),
    y1: mk('y1', startOfToday - 3_600_000),
    o1: mk('o1', startOfToday - 30 * 86_400_000),
  } };
  const width = (w: number) => Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => w });
  afterEach(() => { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });

  it('groups chats under Today / Yesterday / Older by last activity, one line each', () => {
    noOutside();
    renderWithIdx(<AllChatsPage />, { state: dated });
    expect(groups()).toEqual(['Today2 chats', 'Yesterday1 chat', 'Older1 chat']);
    expect(shown()).toEqual(['t1', 't2', 'y1', 'o1']);
    const row = list().querySelector<HTMLElement>('[data-all-chat="t1"]')!;
    expect(row.querySelector('[data-chat-line]')).toHaveTextContent('Title t1');
    expect(within(row).getByText('compared the two prices').closest('[data-chat-line]')).not.toBeNull();
  });
  it('the preview pane shows only on a wide page', async () => {
    noOutside();
    width(1200);
    const { unmount } = renderWithIdx(<AllChatsPage />, { state: dated });
    expect(screen.queryByTestId('all-chats-preview')).toBeNull();
    unmount();
    width(1800);
    renderWithIdx(<AllChatsPage />, { state: dated });
    const pane = await screen.findByTestId('all-chats-preview');
    expect(pane).toHaveAttribute('data-preview-chat', 't1');
    expect(screen.getByTestId('all-chats-preview-summary')).toHaveTextContent('compared the two prices');
  });
  it('Up / Down move over chats (headings skipped), the preview follows, Enter opens', async () => {
    noOutside();
    width(1800);
    const { user, store } = renderWithIdx(<AllChatsPage />, { state: dated });
    await screen.findByTestId('all-chats-preview');
    const search = screen.getByRole('searchbox');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByTestId('all-chats-preview')).toHaveAttribute('data-preview-chat', 'y1'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });
});
