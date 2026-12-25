import { MASTER_CHAT } from '@idx/protocol/config-master';
import { afterEach, describe, expect, it } from 'vitest';
import { useLabsStore } from './labs';
import { makeAttention, makeProject, makeSession, T0 } from '../test/fixtures';
import type { IdxState } from './store';
import { activityAt, activityOf, byActivity, byCreated, projectSummary, groupSessions, stripOrder, windowTitle, windowPlaces, sidebarChats, chatTitle, isListedProject, isQuickChat, isProjectBusy, placeOf, projectLabel, UNTITLED_SANDBOX, viewWindowTitle, popOutSpecOf, poppedSession } from './selectors';

const DAY = 86_400_000;
it('groups sessions into Working / Idle / Settled (Needs you: needsYou.test.ts)', () => {
  const now = T0 + 3 * DAY;
  const g = groupSessions([
    makeSession({ id: 'w', status: 'working', lastEventAt: now }),
    makeSession({ id: 'i', status: 'done', lastEventAt: now - 1000 }),
    makeSession({ id: 'old', status: 'done', lastEventAt: now - 2 * DAY }),
    makeSession({ id: 'pin', status: 'idle', lastEventAt: now - 2 * DAY, pinned: true }),
    makeSession({ id: 'arch', status: 'idle', archived: true, lastEventAt: now }),
  ], now, DAY);
  expect(g.working.map((s) => s.id)).toEqual(['w']);
  expect(g.idle.map((s) => s.id)).toEqual(['pin', 'i']);
  expect(g.settled.map((s) => s.id)).toEqual(['old']);
});
describe('stripOrder', () => {
  it('ticket 108: folders and sandbox projects alike, in window order; quick chats, unknown and archived dropped', () => {
    const projects = {
      a: makeProject({ id: 'a', kind: 'sandbox' }), b: makeProject({ id: 'b', kind: 'repo', quick: false }), c: makeProject({ id: 'c', archived: true }),
      s: makeProject({ id: 's', kind: 'sandbox', quick: false }), d: makeProject({ id: 'd', kind: 'repo', quick: false }),
    };
    expect(stripOrder({ windowProjectIds: ['a', 'b', 'c', 'x', 's', 'd'], projects })).toEqual(['b', 's', 'd']);
  });
  it('a quick chat never gets a strip tab, even while it is in front', () => {
    const projects = { a: makeProject({ id: 'a', kind: 'sandbox', quick: true }), b: makeProject({ id: 'b', kind: 'repo' }) };
    expect(stripOrder({ windowProjectIds: ['b', 'a'], projects })).toEqual(['b']);
  });
});

describe('windowPlaces', () => {
  const projects = {
    f: makeProject({ id: 'f', kind: 'repo' }), c1: makeProject({ id: 'c1', kind: 'sandbox' }), c2: makeProject({ id: 'c2', kind: 'sandbox' }),
    sb: makeProject({ id: 'sb', kind: 'sandbox', quick: false }),
  };
  it('the quick chat in front joins the window; quick chats behind it leave; folders and sandbox projects stay', () => {
    expect(windowPlaces(['f', 'sb'], projects, 'c1')).toEqual(['f', 'sb', 'c1']);
    expect(windowPlaces(['f', 'sb', 'c1'], projects, 'c2')).toEqual(['f', 'sb', 'c2']);
    expect(windowPlaces(['f', 'sb', 'c2'], projects, 'f')).toEqual(['f', 'sb']);
    expect(windowPlaces(['f', 'c2'], projects, null)).toEqual(['f']);
  });
});

describe('ticket 110: quick chat vs sandbox project', () => {
  it('a sandbox is a quick chat until the host says otherwise (quick: false); a repo never is', () => {
    expect(isQuickChat(makeProject({ kind: 'sandbox' }))).toBe(true);
    expect(isQuickChat(makeProject({ kind: 'sandbox', quick: true }))).toBe(true);
    expect(isQuickChat(makeProject({ kind: 'sandbox', quick: false }))).toBe(false);
    expect(isQuickChat(makeProject({ kind: 'repo' }))).toBe(false);
    expect(isListedProject(makeProject({ kind: 'sandbox', quick: false }))).toBe(true);
    expect(isListedProject(makeProject({ kind: 'sandbox', quick: false, archived: true }))).toBe(false);
    expect(isListedProject(makeProject({ kind: 'sandbox' }))).toBe(false);
  });
  it('labels: an untitled quick chat is "New chat", an untitled sandbox "Untitled sandbox"; places say "Quick chat" or the name', () => {
    expect(projectLabel(makeProject({ kind: 'sandbox', name: 'chat-abc234' }))).toBe('New chat');
    expect(projectLabel(makeProject({ kind: 'sandbox', quick: false, name: 'chat-abc234' }))).toBe(UNTITLED_SANDBOX);
    expect(placeOf(makeProject({ kind: 'sandbox', name: 'x' }))).toBe('Chat');
    expect(placeOf(makeProject({ kind: 'sandbox', quick: false, name: 'Spike' }))).toBe('Spike');
  });
  it('sidebarChats lists quick chats only; a sandbox project lives under Projects', () => {
    const projects = { q: makeProject({ id: 'q', kind: 'sandbox' }), s: makeProject({ id: 's', kind: 'sandbox', quick: false }) };
    expect(sidebarChats({ projects, sessions: {}, pendingArchive: {} }).map((r) => r.project.id)).toEqual(['q']);
  });
});

describe('sidebarChats (D1)', () => {
  it('every live sandbox, newest activity first, titled by its newest session; folders, archived and mid-Undo skipped', () => {
    const projects = {
      f: makeProject({ id: 'f', kind: 'repo', lastOpenedAt: 99 }),
      old: makeProject({ id: 'old', kind: 'sandbox', name: 'chat-old', createdAt: 1, lastOpenedAt: 1 }),
      mid: makeProject({ id: 'mid', kind: 'sandbox', name: 'chat-mid', createdAt: 2, lastOpenedAt: 2 }),
      gone: makeProject({ id: 'gone', kind: 'sandbox', archived: true, createdAt: 50, lastOpenedAt: 50 }),
      fresh: makeProject({ id: 'fresh', kind: 'sandbox', name: 'chat-fresh', createdAt: 3, lastOpenedAt: 3 }),
    };
    const sessions = {
      s1: makeSession({ id: 's1', projectId: 'old', title: 'Regex for SRT', lastEventAt: 1, lastActivityAt: 40 }),
      s2: makeSession({ id: 's2', projectId: 'mid', title: 'Draft invoice', lastEventAt: 99, lastActivityAt: 10 }),
      s3: makeSession({ id: 's3', projectId: 'mid', title: 'Hidden', lastActivityAt: 60 }),
    };
    const rows = sidebarChats({ projects, sessions, pendingArchive: { s3: true } });
    expect(rows.map((r) => r.project.id)).toEqual(['old', 'mid', 'fresh']);
    expect(rows.map(chatTitle)).toEqual(['Regex for SRT', 'Draft invoice', 'chat-fresh']);
  });
});

describe('IDX-1587: the CEO is listed once', () => {
  const lab = (on: boolean) => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: on ? ('on' as const) : ('off' as const), projects: [], cap: null }] });
  afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });
  const st = () => ({
    projects: { c: makeProject({ id: 'c', kind: 'sandbox' }), o: makeProject({ id: 'o', kind: 'sandbox' }) },
    sessions: { ceo: makeSession({ id: 'ceo', projectId: 'c', role: 'master', masterScope: 'all' }), other: makeSession({ id: 'other', projectId: 'o' }) },
    pendingArchive: {},
  });
  it('with the work list on, the CEO\'s sandbox is not a row of the Chats section (it has its pinned row); other chats stay', () => {
    useLabsStore.setState({ snapshot: lab(true), load: 'ready' });
    expect(sidebarChats(st()).map((r) => r.project.id)).toEqual(['o']);
  });
  it('with it off the chat is an ordinary chat and is listed', () => {
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    expect(sidebarChats(st()).map((r) => r.project.id).sort()).toEqual(['c', 'o']);
  });
});

describe('windowTitle (IDX-41, IDX-159)', () => {
  const repo = makeProject({ id: 'p1', name: 'idx', kind: 'repo' });
  const box = makeProject({ id: 'p2', name: 'chat-ab12cd', kind: 'sandbox' });
  const kept = makeProject({ id: 'p3', name: 'dmg-notes', kind: 'sandbox', quick: false });
  const keptUnnamed = makeProject({ id: 'p4', name: 'chat-zz99yy', kind: 'sandbox', quick: false });
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Fix the updater' });
  const s2 = makeSession({ id: 's2', projectId: 'p2', title: 'Explain DMG layouts' });
  const s4 = makeSession({ id: 's4', projectId: 'p4', title: 'Try a layout' });
  const base = { projects: { p1: repo, p2: box, p3: kept, p4: keptUnnamed }, sessions: { s1, s2, s4 }, activeSessionByProject: {} as Record<string, string | null> };

  it('is the product name when no project is active (the main window)', () => {
    expect(windowTitle({ ...base, activeProjectId: null }, 'IDX')).toBe('IDX');
  });
  it('is the project name for a project window, whichever chat is open (the Dock lists windows by it)', () => {
    expect(windowTitle({ ...base, activeProjectId: 'p1', activeSessionByProject: { p1: 's1' } }, 'IDX')).toBe('idx');
    expect(windowTitle({ ...base, activeProjectId: 'p1' }, 'IDX')).toBe('idx');
    // ticket 165: a group window reads "A + 2 more" (archived and quick chats do not count).
    expect(windowTitle({ ...base, activeProjectId: 'p1', windowProjectIds: ['p1', 'p3', 'p4', 'p2'] }, 'IDX')).toBe('idx + 2 more');
    expect(windowTitle({ ...base, activeProjectId: 'p1', windowProjectIds: ['p1'] }, 'IDX')).toBe('idx');
  });
  it('is the chat alone for a quick chat (its folder name means nothing), else the product name', () => {
    expect(windowTitle({ ...base, activeProjectId: 'p2', activeSessionByProject: { p2: 's2' } }, 'IDX')).toBe('Explain DMG layouts');
    expect(windowTitle({ ...base, activeProjectId: 'p2' }, 'IDX')).toBe('IDX');
  });
  it('is "Scratch · <name>" for a sandbox project, never "Untitled"', () => {
    expect(windowTitle({ ...base, activeProjectId: 'p3' }, 'IDX')).toBe('Scratch · dmg-notes');
    expect(windowTitle({ ...base, activeProjectId: 'p4', activeSessionByProject: { p4: 's4' } }, 'IDX')).toBe('Scratch · Try a layout');
    expect(windowTitle({ ...base, activeProjectId: 'p4' }, 'IDX')).toBe('Scratch folder');
  });
});

describe('IDX-688 one activity time', () => {
  it('activityAt is lastActivityAt, else creation; a status change (lastEventAt) never counts', () => {
    expect(activityAt(makeSession({ createdAt: T0, lastEventAt: T0 + 9000 }))).toBe(T0);
    expect(activityAt(makeSession({ createdAt: T0, lastEventAt: T0 + 9000, lastActivityAt: T0 + 5 }))).toBe(T0 + 5);
  });
  it('byActivity sorts newest activity first, ties by newest created', () => {
    const a = makeSession({ id: 'a', createdAt: T0, lastActivityAt: T0 + 10 });
    const b = makeSession({ id: 'b', createdAt: T0 + 1, lastActivityAt: T0 + 10 });
    const c = makeSession({ id: 'c', createdAt: T0 + 2, lastEventAt: T0 + 99_999 });
    expect([a, c, b].sort(byActivity).map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });
  it('a creation tie uses the stored title in natural order, then the id', () => {
    const rows = [
      makeSession({ id: 'z', createdAt: T0, title: 'Sidebar chat 10' }),
      makeSession({ id: 'a', createdAt: T0, title: 'Sidebar chat 02' }),
      makeSession({ id: 'm', createdAt: T0, title: 'Sidebar chat 01' }),
      makeSession({ id: 'b', createdAt: T0, title: 'Tool run' }),
      makeSession({ id: 'c', createdAt: T0, title: 'Still writing' }),
    ];
    expect([...rows].sort(byCreated).map((x) => x.title)).toEqual(['Sidebar chat 01', 'Sidebar chat 02', 'Sidebar chat 10', 'Still writing', 'Tool run']);
    expect([makeSession({ id: 'b', createdAt: T0, title: 'Same' }), makeSession({ id: 'a', createdAt: T0, title: 'Same' })].sort(byCreated).map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('a project row shows the same activity time its order uses; opening it changes nothing', () => {
    const p = makeProject({ id: 'p1', lastOpenedAt: T0 + 50_000 });
    const chats = [makeSession({ projectId: 'p1', lastActivityAt: T0 + 100, lastEventAt: T0 + 40_000 })];
    expect(activityOf(p, chats)).toBe(T0 + 100);
    const sum = projectSummary({ sessions: { x: chats[0]! }, pendingArchive: {}, attention: [] }, p);
    expect(sum.activity).toBe(T0 + 100);
  });
});

describe('isProjectBusy', () => {
  it('a needs_you chat is calm once it is in the archive undo window, even when the other facts are the same objects', () => {
    const sessions = { s1: makeSession({ id: 's1', projectId: 'p1', status: 'needs_you' }) };
    const attention: IdxState['attention'] = [];
    const permissions: IdxState['permissions'] = {};
    const first = { sessions, attention, permissions, pendingArchive: {} } as unknown as IdxState;
    expect(isProjectBusy(first, 'p1')).toBe('needs_you');
    const second = { sessions, attention, permissions, pendingArchive: { s1: true } } as unknown as IdxState;
    expect(isProjectBusy(second, 'p1')).toBeNull();
  });
});

describe('IDX-1587: a CEO or Team Lead window is named by its role and found by its role', () => {
  const lead = makeSession({ id: 'm1', projectId: 'p1', role: 'master', title: 'x' });
  const ceo = makeSession({ id: 'c1', projectId: 'hidden', role: 'master', masterScope: 'all', title: 'x' });
  const view = (ref: Record<string, string>, projectId = 'p1') => ({ id: 'v1', kind: 'session' as const, projectId, ref, windowId: 'vw1', homeWindowId: 'w1', createdAt: 1 });
  const projects = { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site' }) };
  it('with no chat yet the title is the role (Team Lead with the project); with a chat it is the chat\'s name', () => {
    expect(viewWindowTitle({ projects, sessions: {} }, view({ master: 'project' }), 'IDX')).toBe('Team Lead \u00b7 site');
    expect(viewWindowTitle({ projects, sessions: {} }, view({ master: 'app' }), 'IDX')).toBe('CEO');
    expect(viewWindowTitle({ projects, sessions: { m1: { ...lead, masterName: 'Ada', title: 'Ada' } } }, view({ master: 'project' }), 'IDX')).toBe('Ada');
    expect(viewWindowTitle({ projects, sessions: { c1: ceo } }, view({ master: 'app' }, 'hidden'), 'IDX')).toBe('CEO');
  });
  it('a coordinator pops out by role; any other chat by id; the window is found by role from the chat id', () => {
    expect(popOutSpecOf(lead)).toEqual({ kind: 'session', projectId: 'p1', ref: { master: 'project' } });
    expect(popOutSpecOf(ceo)).toEqual({ kind: 'session', projectId: 'hidden', ref: { master: 'app' } });
    expect(popOutSpecOf(makeSession({ id: 's9', projectId: 'p1' }))).toEqual({ kind: 'session', projectId: 'p1', ref: { sessionId: 's9' } });
    const st = { views: { v1: view({ master: 'project' }) }, windowId: 'main', sessions: { m1: lead, c1: ceo } };
    expect(poppedSession(st, 'p1', 'm1')?.id).toBe('v1');
    expect(poppedSession({ ...st, views: { v1: view({ master: 'app' }, 'hidden') } }, 'hidden', 'c1')?.id).toBe('v1');
    expect(poppedSession({ ...st, windowId: 'vw1' }, 'p1', 'm1')).toBeNull(); // the window that shows it is not "elsewhere"
  });
});

describe('ticket 1762: a rename or other metadata change never moves a chat in the sidebar', () => {
  const quiet = makeSession({ id: 'q1', title: 'Old name', createdAt: T0, lastActivityAt: T0 + DAY, lastEventAt: T0 + DAY, updatedAt: T0 + DAY });
  const busy = makeSession({ id: 'q2', title: 'Busy', createdAt: T0 + 1, lastActivityAt: T0 + 2 * DAY, lastEventAt: T0 + 2 * DAY, updatedAt: T0 + 2 * DAY });
  const order = (list: readonly ReturnType<typeof makeSession>[]) => list.slice().sort(byActivity).map((x) => x.id);

  it('keeps the order and the age when only the title and updatedAt change', () => {
    const renamed = { ...quiet, title: 'Brand new name', titleSource: 'user' as const, updatedAt: T0 + 5 * DAY, pinned: false };
    expect(order([quiet, busy])).toEqual(['q2', 'q1']);
    expect(order([renamed, busy])).toEqual(['q2', 'q1']);
    expect(activityAt(renamed)).toBe(activityAt(quiet));
  });

  it('a real message still moves it up', () => {
    expect(order([{ ...quiet, lastActivityAt: T0 + 3 * DAY }, busy])).toEqual(['q1', 'q2']);
  });
});
