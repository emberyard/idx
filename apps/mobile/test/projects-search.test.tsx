import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Attention, Project, ProjectCard, Session, SessionSearchHit } from '@idx/protocol/schemas';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { ProjectDetail } from '../src/screens/ProjectDetail';
import { ProjectsScreen } from '../src/screens/Projects';
import { SearchScreen } from '../src/screens/Search';
import { searchMessages } from '../src/net';
import { useApp } from '../src/store';

const now = Date.now();
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p1', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: now - 1000, ...over } as unknown as Session);
const project = (id: string, over: Partial<Project> = {}): Project => ({ id, name: id, path: `/x/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false, ...over } as unknown as Project);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p1', kind, since } as unknown as Attention);
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const hit = (over: Partial<SessionSearchHit> = {}): SessionSearchHit => ({ sessionId: 'a', projectId: 'p1', messageId: 'm1', role: 'assistant', ts: now, snippet: 'the pairing code rides in the fragment', matchStart: 4, matchLength: 7, matches: [[4, 7]], cli: 'claude', ...over } as SessionSearchHit);
const fakeConn = (answers: Record<string, (p: unknown) => unknown>) => {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); const f = answers[m]; if (!f) throw new Error(`no ${m}`); return f(p); }) } as unknown as Connection;
  return { conn, calls };
};
/** Let the debounced search fire and answer, inside act. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, PHONE_V2.search.debounceMs + 150));
const card: ProjectCard = { projectId: 'p1', branch: 'feat/x', dirty: 2, unpushed: 1, chats: 2 } as unknown as ProjectCard;

beforeEach(() => {
  jest.useRealTimers();
  useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, v2: true, tab: 'projects', route: { name: 'inbox' }, cards: {},
    projects: [project('p1', { pinned: true, pinRank: 1 }), project('p2')],
    sessions: { a: session('a', { title: 'Pairing fix', status: 'needs_you' }), b: session('b', { status: 'working' }), c: session('c', { projectId: 'p2', title: 'Other thing' }) },
    attention: [attn('a', 'permission', 1)], snoozes: [] });
});

describe('Projects tab', () => {
  it('lists pinned then the rest with live status and the branch', async () => {
    useApp.setState({ cards: { p1: card } });
    await render(wrap(<ProjectsScreen />));
    expect(screen.getByTestId('project-p1')).toHaveTextContent(/1 needs you · 1 running · feat\/x/);
    expect(screen.getByTestId('project-p2')).toHaveTextContent(new RegExp(PHONE_V2.copy.projects.quiet));
    const order = screen.getAllByTestId(/^project-p/).map((n) => String(n.props.testID));
    expect(order).toEqual(['project-p1', 'project-p2']);
  });
  it('filters by name and says when nothing matches', async () => {
    await render(wrap(<ProjectsScreen />));
    fireEvent.changeText(screen.getByTestId('projects-filter'), 'p2');
    await waitFor(() => expect(screen.queryByTestId('project-p1')).toBeNull());
    fireEvent.changeText(screen.getByTestId('projects-filter'), 'zzz');
    expect(await screen.findByTestId('projects-empty')).toBeTruthy();
  });
  it('asks the Mac for cards, and reads a Mac without them as no branch', async () => {
    const { conn, calls } = fakeConn({ 'project.cards': () => ({ cards: [card], refreshing: 0 }) });
    await render(wrap(<ProjectsScreen conn={conn} />));
    await waitFor(() => expect(useApp.getState().cards.p1?.branch).toBe('feat/x'));
    expect(calls[0]).toEqual(['project.cards', {}]);
  });
});

describe('Project detail', () => {
  it('shows chats, the branch with unsaved counts, the worktree note and results of this project only', async () => {
    useApp.setState({ cards: { p1: card } });
    const { conn } = fakeConn({
      'project.cards': () => ({ cards: [card], refreshing: 0 }),
      'session.results': () => [
        { sessionId: 'a', projectId: 'p1', spokenSummary: 'Fixed pairing.', finishedAt: now, outcome: 'done' },
        { sessionId: 'c', projectId: 'p2', spokenSummary: 'Other.', finishedAt: now, outcome: 'done' },
      ],
    });
    await render(wrap(<ProjectDetail id="p1" conn={conn} />));
    expect(screen.getByTestId('chat-a')).toBeTruthy();
    expect(screen.queryByTestId('chat-c')).toBeNull();
    expect(screen.getByTestId('project-branch-row')).toHaveTextContent(/feat\/x/);
    expect(screen.getByTestId('project-branch-row')).toHaveTextContent(/2 changed files · 1 commit not pushed/);
    // Round 2: the "Mac does not report worktrees yet" apology is gone.
    expect(screen.queryByTestId('project-worktrees-note')).toBeNull();
    expect(await screen.findByTestId('result-a')).toBeTruthy();
    expect(screen.queryByTestId('result-c')).toBeNull();
    fireEvent.press(screen.getByTestId('project-new-chat'));
    expect(useApp.getState().route).toEqual({ name: 'new-chat', projectId: 'p1' });
  });
  it('a missing project reads as empty, not a crash', async () => {
    await render(wrap(<ProjectDetail id="nope" />));
    expect(screen.getByTestId('project-missing')).toBeTruthy();
  });
});

describe('Search', () => {
  it('needs 2 letters, then shows chats by title, message hits and projects, and never sends a short query', async () => {
    const { conn, calls } = fakeConn({ 'session.search': () => [hit()], 'search.status': () => ({ enabled: true, state: 'ready', indexed: 1, total: 1 }) });
    await render(wrap(<SearchScreen conn={conn} />));
    expect(screen.getByTestId('search-hint')).toBeTruthy();
    await act(async () => { fireEvent.changeText(screen.getByTestId('search-input'), 'p'); });
    await act(settle);
    expect(calls).toHaveLength(0);
    await act(async () => { fireEvent.changeText(screen.getByTestId('search-input'), 'pair'); });
    await act(settle);
    expect(screen.getByTestId('hit-m1')).toBeTruthy();
    expect(screen.getByTestId('found-chat-a')).toBeTruthy();
    expect(calls.find((c) => c[0] === 'session.search')![1]).toEqual({ query: 'pair', limit: PHONE_V2.search.hitLimit });
  });
  it('finds a project by name', async () => {
    await render(wrap(<SearchScreen />));
    fireEvent.changeText(screen.getByTestId('search-input'), 'p2');
    expect(await screen.findByTestId('found-project-p2')).toBeTruthy();
  });
  it('filter chips narrow the chats and clear', async () => {
    useApp.setState({ sessions: { ...useApp.getState().sessions, g: session('g', { title: 'Pairing gemini', kind: 'gemini' as never }) } });
    await render(wrap(<SearchScreen />));
    fireEvent.changeText(screen.getByTestId('search-input'), 'pairing');
    expect(await screen.findByTestId('found-chat-a')).toBeTruthy();
    expect(screen.getByTestId('found-chat-g')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('search-filters')); });
    await act(async () => { fireEvent.press(screen.getByTestId('filter-cli-gemini')); });
    await waitFor(() => expect(screen.queryByTestId('found-chat-a')).toBeNull());
    expect(screen.getByTestId('found-chat-g')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('filter-clear')); });
    expect(await screen.findByTestId('found-chat-a')).toBeTruthy();
  });
  it('says so when the Mac index is off or search failed, and the scope line is always there', async () => {
    const off = fakeConn({ 'session.search': () => [], 'search.status': () => ({ enabled: false, state: 'off', indexed: 0, total: 0 }) });
    await render(wrap(<SearchScreen conn={off.conn} />));
    expect(screen.getByTestId('search-scope')).toHaveTextContent(PHONE_V2.copy.search.scope);
    await act(async () => { fireEvent.changeText(screen.getByTestId('search-input'), 'pairing'); });
    await act(settle);
    expect(screen.getByTestId('search-note')).toHaveTextContent(PHONE_V2.copy.search.indexOff);
  });
  it('searchMessages: failure is reported, not thrown; an older Mac without search.status reads as ready', async () => {
    expect(await searchMessages(fakeConn({}).conn, 'pair')).toEqual({ ok: false });
    expect(await searchMessages(fakeConn({ 'session.search': () => [hit()] }).conn, 'pair')).toMatchObject({ ok: true, index: 'ready' });
  });
});
