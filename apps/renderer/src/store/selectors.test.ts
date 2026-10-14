import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession, T0 } from '../test/fixtures';
import { groupSessions, nextAttention, stripOrder, windowTitle, windowPlaces, sidebarChats, chatTitle, isListedProject, isQuickChat, placeOf, projectLabel, UNTITLED_SANDBOX } from './selectors';

const DAY = 86_400_000;
it('groups sessions into Needs you / Working / Idle / Settled', () => {
  const now = T0 + 3 * DAY;
  const g = groupSessions([
    makeSession({ id: 'n', status: 'needs_you', lastEventAt: now }),
    makeSession({ id: 'e', status: 'error', lastEventAt: now - 10 }),
    makeSession({ id: 'w', status: 'working', lastEventAt: now }),
    makeSession({ id: 'i', status: 'done', lastEventAt: now - 1000 }),
    makeSession({ id: 'old', status: 'done', lastEventAt: now - 2 * DAY }),
    makeSession({ id: 'pin', status: 'idle', lastEventAt: now - 2 * DAY, pinned: true }),
    makeSession({ id: 'arch', status: 'idle', archived: true, lastEventAt: now }),
  ], now, DAY);
  expect(g.needsYou.map((s) => s.id)).toEqual(['n', 'e']);
  expect(g.working.map((s) => s.id)).toEqual(['w']);
  expect(g.idle.map((s) => s.id)).toEqual(['pin', 'i']);
  expect(g.settled.map((s) => s.id)).toEqual(['old']);
});
it('cycles only attention that needs you (permission / question / error), oldest first', () => {
  const items = [
    makeAttention({ sessionId: 'done1', kind: 'done', since: 1 }),
    makeAttention({ sessionId: 'q', kind: 'question', since: 5 }),
    makeAttention({ sessionId: 'p', kind: 'permission', since: 3 }),
  ];
  expect(nextAttention(items, null)?.sessionId).toBe('p');
  expect(nextAttention(items, 'p')?.sessionId).toBe('q');
  expect(nextAttention(items, 'q')?.sessionId).toBe('p');
  expect(nextAttention([makeAttention({ sessionId: 'done1', kind: 'done', since: 1 })], null)).toBeNull();
  expect(nextAttention([], null)).toBeNull();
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
    expect(placeOf(makeProject({ kind: 'sandbox', name: 'x' }))).toBe('Quick chat');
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
      s1: makeSession({ id: 's1', projectId: 'old', title: 'Regex for SRT', lastEventAt: 40 }),
      s2: makeSession({ id: 's2', projectId: 'mid', title: 'Draft invoice', lastEventAt: 10 }),
      s3: makeSession({ id: 's3', projectId: 'mid', title: 'Hidden', lastEventAt: 60 }),
    };
    const rows = sidebarChats({ projects, sessions, pendingArchive: { s3: true } });
    expect(rows.map((r) => r.project.id)).toEqual(['old', 'mid', 'fresh']);
    expect(rows.map(chatTitle)).toEqual(['Regex for SRT', 'Draft invoice', 'chat-fresh']);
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
  it('is "Sandbox · <name>" for a sandbox project, never "Untitled"', () => {
    expect(windowTitle({ ...base, activeProjectId: 'p3' }, 'IDX')).toBe('Sandbox · dmg-notes');
    expect(windowTitle({ ...base, activeProjectId: 'p4', activeSessionByProject: { p4: 's4' } }, 'IDX')).toBe('Sandbox · Try a layout');
    expect(windowTitle({ ...base, activeProjectId: 'p4' }, 'IDX')).toBe('Sandbox');
  });
});
