import userEvent from '@testing-library/user-event';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
    expect(screen.queryByTestId('all-chats-filter-needsYou')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Work' })).toBeNull();
    await user.click(screen.getByTestId('all-chats-filter-pinned'));
    expect(shown()).toEqual(['c5']);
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

const noOutside = () => useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
const groups = () => [...list().querySelectorAll('[data-work-group]')].map((e) => e.textContent);

describe('ticket 1941 All chats searches what was said', () => {
  const said = { sessionId: 'c4', projectId: 'p1', messageId: 'm9', role: 'assistant', ts: now, snippet: 'so the quokka budget is fine', matchStart: 7, matchLength: 6, matches: [[7, 6]], cli: 'claude' };

  it('lists a chat for a word only its messages have, shows the matching line, and ↵ opens at that message', async () => {
    noOutside();
    const client = createFakeHost({ 'session.search': () => [said] } as never);
    const { user, store } = renderWithIdx(<AllChatsPage />, { state, client });
    await user.type(screen.getByRole('searchbox'), 'quokka');
    await waitFor(() => expect(shown()).toEqual(['c4']));
    expect(list().querySelector('[data-all-chat="c4"] [data-chat-match] mark')).toHaveTextContent('quokka');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });
  it('names an archived chat that has the word, so it never looks as if it does not exist', async () => {
    noOutside();
    const gone = { ...Object.values(state.sessions!)[0]!, id: 'old1', title: 'Quokka notes', projectId: 'p1', archived: true };
    const client = createFakeHost({ 'session.search': () => [{ ...said, sessionId: 'old1' }], 'session.list': () => [gone], 'project.list': () => Object.values(state.projects!) } as never);
    renderWithIdx(<AllChatsPage />, { state, client });
    await userEvent.type(screen.getByRole('searchbox'), 'quokka');
    await waitFor(() => expect(screen.getByTestId('all-chats-archived')).toHaveTextContent('Also in Archive: “Quokka notes”.'));
    expect(client.calls.find((c) => c.method === 'session.search')!.params).toMatchObject({ perChat: true });
    expect(screen.getByTestId('all-chats-open-archive')).toBeInTheDocument();
  });
  it('opens with the words ⌘K handed over', async () => {
    noOutside();
    const client = createFakeHost({ 'session.search': () => [said] } as never);
    renderWithIdx(<AllChatsPage />, { state: { ...state, chatsStartQuery: 'quokka' }, client });
    expect(screen.getByRole('searchbox')).toHaveValue('quokka');
    await waitFor(() => expect(shown()).toEqual(['c4']));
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
