import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ATTENTION_STATE } from '#config';
import { HOME_PAGE } from '@idx/protocol/config-home';
import type { ChatRecap } from '@idx/protocol/schemas';
import type { ProjectCard } from '../host/rpc';
import type { NeedsYouEntry } from '../store/attention';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { Sidebar } from '../sidebar/Sidebar';
import { resetRecapLines } from './recapLine';
import { holdSections, ticketGroups, homeSections, type HomeFacts } from './homeSections';
import { HomePage } from './HomePage';

/** ticket 727: Home (the landing page) and its lists. */

const NOW = Date.now();
const MIN = 60_000;
const DAY = 86_400_000;
const P = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', quick: false }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', path: '/code/site', quick: false }) };
const card = (o: Partial<ProjectCard>): ProjectCard => ({
  projectId: 'p2', description: null, descriptionSource: null, stack: [], monorepo: false, git: true, remote: null, branch: 'main', dirty: 3, unpushed: 0, chats: 0,
  lastActivityAt: NOW - 120 * DAY, lastActivitySource: 'commit', state: 'dormant', unsaved: true, unsavedReasons: ['dirty'], suggestArchive: false, folderMissing: false, sampled: false, computedAt: NOW, ...o,
} as ProjectCard);
const entry = (sessionId: string, since: number): NeedsYouEntry => ({ sessionId, projectId: 'p1', session: makeSession({ id: sessionId }), reason: 'approve', since, waiting: null as never });
const facts = (o: Partial<HomeFacts> = {}): HomeFacts => ({ sessions: {}, projects: P, pendingArchive: {}, attention: [], needsYou: [], cards: {}, snoozed: {}, parked: {}, now: NOW, ...o });
const at = (m: number) => ({ lastEventAt: NOW - m * MIN, lastActivityAt: NOW - m * MIN, createdAt: NOW - (m + 10) * MIN });

describe('homeSections (pure)', () => {
  const sessions = {
    wait: makeSession({ id: 'wait', projectId: 'p1', status: 'needs_you', ...at(5) }),
    work: makeSession({ id: 'work', projectId: 'p1', status: 'working', ...at(1) }),
    done: makeSession({ id: 'done', projectId: 'p1', ...at(3) }),
    pr: makeSession({ id: 'pr', projectId: 'p2', ...at(60), labels: { pr: 42, ticket: 'IDX-9' } }),
    old: makeSession({ id: 'old', projectId: 'p1', ...at(600), labels: { ticket: 'IDX-9' } }),
    older: makeSession({ id: 'older', projectId: 'p2', ...at(900) }),
    parked: makeSession({ id: 'parked', projectId: 'p1', ...at(2) }),
    snoozed: makeSession({ id: 'snoozed', projectId: 'p1', ...at(2) }),
    gone: makeSession({ id: 'gone', projectId: 'p1', archived: true, ...at(1) }),
    shell: makeSession({ id: 'shell', projectId: 'p1', kind: 'shell', ...at(1) }),
  };
  const f = facts({ sessions, needsYou: [entry('wait', NOW - 5 * MIN)], attention: [makeAttention({ sessionId: 'done', kind: 'done', since: NOW - 3 * MIN })], parked: { parked: 1 }, snoozed: { snoozed: {} }, cards: { p2: card({}), p1: card({ projectId: 'p1', state: 'active' }) } });

  it('each chat lands in one section: Needs you > Working > Ready for review > Pick up; archived, shells, parked and snoozed never', () => {
    const s = homeSections(f);
    expect(s.needsYou.map((r) => r.session.id)).toEqual(['wait']);
    expect(s.working.map((r) => r.session.id)).toEqual(['work']);
    expect(s.review.map((r) => [r.session.id, r.kind])).toEqual([['done', 'unread'], ['pr', 'prSeen']]);
    expect(s.pickUp.map((r) => r.session.id)).toEqual(['old', 'older']);
  });
  it('ticket 755: Working is the chat status, as on its row; a CLI process kept alive between turns (the live set) is idle, not Working', () => {
    const live = makeSession({ id: 'live', projectId: 'p1', status: 'idle', ...at(1) });
    const s = homeSections(facts({ sessions: { ...sessions, live }, live: { live: true } }));
    expect(s.working.map((r) => r.session.id)).toEqual(['work']);
  });
  it('a PR seen counts for 7 days only; unsaved lists Quiet/Dormant folders with unsaved work only; tickets group by label', () => {
    const late = homeSections({ ...f, now: NOW + HOME_PAGE.prSeenMs + DAY });
    expect(late.review.map((r) => r.session.id)).not.toContain('pr');
    const s = homeSections(f);
    expect(s.unsaved.map((u) => u.projectId)).toEqual(['p2']);
    expect(s.tickets).toHaveLength(1);
    expect(s.tickets[0]).toMatchObject({ key: 'IDX-9', state: 'quiet' });
    expect(s.tickets[0]!.chats.map((x) => x.id)).toEqual(['pr', 'old']);
  });
  it('held: a chat that changes section stays where it was; a new one joins the end; a gone one leaves; released, the new sections apply', () => {
    const before = homeSections(f);
    const stuck = { ...f, needsYou: [entry('wait', NOW - 5 * MIN), entry('work', NOW - MIN)], attention: [...f.attention, makeAttention({ sessionId: 'old', kind: 'done', since: NOW })] };
    const next = homeSections(stuck);
    expect(next.needsYou.map((r) => r.session.id)).toEqual(['wait', 'work']);
    const held = holdSections(before, next, true);
    expect(held.needsYou.map((r) => r.session.id)).toEqual(['wait']);
    expect(held.working.map((r) => r.session.id)).toEqual(['work']);
    expect(held.pickUp.map((r) => r.session.id)).toContain('old'); // stays in Pick up, not moved to Ready for review
    expect(holdSections(before, homeSections({ ...f, sessions: { ...f.sessions, work: { ...f.sessions.work!, archived: true } } }), true).working).toEqual([]);
    expect(holdSections(before, next, false)).toBe(next);
  });
  it('ticket state is the loudest of its chats; old chats leave the ticket list', () => {
    const chats = [makeSession({ id: 'a', ...at(1), labels: { ticket: 'X-1' } }), makeSession({ id: 'b', status: 'working', ...at(2), labels: { ticket: 'X-1' } }), makeSession({ id: 'c', ...at(40 * 24 * 60), labels: { ticket: 'X-2' } })];
    expect(ticketGroups(chats, { needsYou: [], attention: [], now: NOW }).map((t) => [t.key, t.state])).toEqual([['X-1', 'running']]);
    expect(ticketGroups(chats, { needsYou: [entry('a', NOW)], attention: [], now: NOW })[0]!.state).toBe('needs_you');
  });
});

const recap = (o: Partial<ChatRecap> = {}): ChatRecap => ({
  sessionId: 'x', kind: 'claude', firstAsks: ['Build the labels'], lastAsks: ['Build the labels', 'now the tab strip'], lastReply: 'Done.', files: { count: 0, add: 0, del: 0, paths: [] },
  ticket: null, pr: null, contextTokens: null, compacted: false, transcriptPath: null, messageCount: 4, ...o,
});
afterEach(() => { usePrefs.setState({ ...DEFAULT_PREFS }); resetRecapLines(); });

describe('HomePage', () => {
  const ready = { recentLoad: { status: 'ready' as const, error: null } };
  const sessions = {
    wait: makeSession({ id: 'wait', projectId: 'p1', title: 'Needs approval', status: 'needs_you', ...at(5) }),
    work: makeSession({ id: 'work', projectId: 'p1', title: 'Running tests', status: 'working', ...at(1) }),
    back: makeSession({ id: 'back', projectId: 'p1', title: 'Old labels', ...at(300), labels: { ticket: 'IDX-702' } }),
  };
  const state = { ...ready, projects: P, sessions, attention: [makeAttention({ sessionId: 'wait', projectId: 'p1', kind: 'permission', since: NOW - 5 * MIN })], projectCards: { p2: card({}) }, view: 'home' as const };

  it('fixed sections with rows, the recap line quoted, no amber and no Needs you list (the sidebar has it), rows open their chat', async () => {
    const client = createFakeHost({ 'session.recap': () => recap(), 'project.cards': () => ({ cards: [card({})], refreshing: 0 }) });
    const { user, store } = renderWithIdx(<HomePage />, { client, state });
    const ids = [...document.querySelectorAll('[data-home-section]')].map((e) => e.getAttribute('data-home-section'));
    // IDX-790: a section at 0 is not shown.
    expect(ids).not.toContain('review');
    expect(ids).toEqual(expect.arrayContaining(['working', 'unsaved', 'tickets']));
    // ticket 879: the sidebar's Needs you list is the one place for a blocked chat; Home does not list it again.
    expect(ids).not.toContain('needsYou');
    expect(document.querySelector('[data-home-row=wait]')).toBeNull();
    expect(document.querySelector('[data-home-section=working] [data-home-row=work]')).not.toBeNull();
    expect(document.querySelector('[data-home-section=unsaved] [data-home-unsaved=p2]')).not.toBeNull();
    expect(document.querySelector('[data-home-ticket=IDX-702]')).not.toBeNull();
    await waitFor(() => expect(document.querySelector('[data-home-row=back]')).toHaveTextContent('now the tab strip'));
    expect(document.querySelectorAll('.bg-attn-needs').length).toBe(0);
    expect(document.querySelector('[data-home-row=work] .bg-attn-needs')).toBeNull();
    await user.click(document.querySelector('[data-home-row=back]') as HTMLElement);
    await waitFor(() => expect(store.getState().view).toBe('chat'));
  });

  it('ticket 1159 (bug): a chat waiting for a go-ahead is not drawn idle on Home, even when no attention item or request is held', () => {
    const waiting = { wait: makeSession({ id: 'wait', projectId: 'p1', title: 'Needs a go-ahead', status: 'needs_you', ...at(5), labels: { ticket: 'IDX-55' } }) };
    renderWithIdx(<HomePage />, { state: { ...ready, projects: P, sessions: waiting, attention: [], view: 'home' as const } });
    const row = document.querySelector('[data-home-ticket=IDX-55]')!;
    expect(row).toHaveAttribute('data-home-ticket-state', 'needs_you');
    expect(row.querySelector('[data-glyph]')).toHaveAttribute('data-glyph', 'answer');
    expect(row.querySelector('[data-mark-slot]')).toBeNull();
  });

  it('IDX-790 D20: an empty Home is one next step, not six zero cards', () => {
    renderWithIdx(<HomePage />, { state: { ...ready, projects: {}, sessions: {}, view: 'home' as const, windowProjectIds: [] } });
    expect(screen.getByTestId('home-next')).toBeInTheDocument();
    expect(document.querySelector('[data-home-section]')).toBeNull();
    expect(screen.queryByTestId('home-new-chat')).toBeNull();
    expect(screen.getByTestId('home-open-folder')).toBeInTheDocument();
  });

  it('ticket 925: Recent chats is the section name, and a recent chat that stopped with an error says Error (as its row and header do)', () => {
    const projects = { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }) };
    const now = Date.now();
    const sessions = { e1: makeSession({ id: 'e1', projectId: 'p1', title: 'Run tests', status: 'error', lastActivityAt: now - 3_600_000, lastEventAt: now - 3_600_000 }) };
    renderWithIdx(<HomePage />, { client: createFakeHost({ 'session.recap': () => recap() }), state: { ...ready, projects, sessions, windowProjectIds: ['p1'], view: 'home' as const } });
    expect(screen.getByRole('region', { name: 'Recent chats' })).toBeInTheDocument();
    expect(document.querySelector('[data-home-row="e1"]')).toHaveTextContent(ATTENTION_STATE.reasons.error.word);
  });

  it('ticket 925: with projects that are only closed here, the empty Home offers Projects, not Open a folder', async () => {
    const projects = { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }) };
    const { user, store } = renderWithIdx(<HomePage />, { state: { ...ready, projects, sessions: {}, windowProjectIds: [], view: 'home' as const } });
    expect(screen.getByTestId('home-next')).toHaveAttribute('data-home-next', 'closed');
    expect(screen.queryByTestId('home-open-folder')).toBeNull();
    await user.click(screen.getByTestId('home-projects'));
    expect(store.getState().view).toBe('projects');
  });

  it('ticket 879: open projects with nothing new show one quiet line, not a second project list', () => {
    const projects = { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }) };
    renderWithIdx(<HomePage />, { state: { ...ready, projects, sessions: {}, windowProjectIds: ['p1'], view: 'home' as const } });
    expect(screen.getByTestId('home-quiet')).toHaveTextContent(HOME_PAGE.copy.quiet);
    expect(document.querySelector('[data-home-open]')).toBeNull();
    expect(document.querySelector('[data-home-section]')).toBeNull();
  });

});

describe('Sidebar: Home entry', () => {
  it('opens Home, marked current', async () => {
    const state = { recentLoad: { status: 'ready' as const, error: null }, projects: P, sessions: {}, activeProjectId: 'p1', windowProjectIds: ['p1'] };
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    // IDX-1163: Home and Board are one Inbox row now.
    await user.click(screen.getByRole('button', { name: /^Inbox/ }));
    expect(store.getState().view).toBe('home');
    expect(screen.getByRole('button', { name: /^Inbox/ })).toHaveAttribute('aria-current', 'true');
  });
});

describe('ticket 879: Home at 4K', () => {
  it('the widest layout spreads the sections over three columns and never adds a project grid', async () => {
    const ro = installResizeObserver();
    try {
      const sessions = {
        a: makeSession({ id: 'a', projectId: 'p1', status: 'working', ...at(1) }),
        t: makeSession({ id: 't', projectId: 'p1', ...at(300), labels: { ticket: 'IDX-702' } }),
      };
      const client = createFakeHost({ 'session.recap': () => recap(), 'project.cards': () => ({ cards: [], refreshing: 0 }) });
      renderWithIdx(<HomePage />, { client, state: { windowProjectIds: ['p1', 'p2'], projects: P, sessions } });
      ro.resizeAll(HOME_PAGE.columns[0].minPx + 100);
      await waitFor(() => expect(document.querySelector('[data-home-columns]')?.getAttribute('data-home-columns')).toBe('3'));
      expect(document.querySelector('[data-home-open]')).toBeNull();
      expect(document.querySelector('[data-home-section=openProjects]')).toBeNull();
    } finally { ro.restore(); }
  });
});
