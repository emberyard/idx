import { act, renderHook, screen } from '@testing-library/react';
import { CHAT_LIST, DAY_MS, LISTS } from '#config';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AllChatsPage } from '../browse/AllChatsPage';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { chatSections, sidebarSections } from '../store/selectors';
import { merge, SidebarHold, useStableOrder } from './stableOrder';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const opts = { days: LISTS.activeDays, cap: LISTS.sidebarActiveProjects, dayMs: DAY_MS };

/** `n` repo projects; the first `active` have a chat today, the rest last moved 30 days ago. */
function seed(n: number, active: number) {
  const projects: Record<string, ReturnType<typeof makeProject>> = {};
  const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  for (let i = 0; i < n; i++) {
    const old = now - 30 * DAY_MS;
    projects[`p${i}`] = makeProject({ id: `p${i}`, name: `project-${String(i).padStart(3, '0')}`, kind: 'repo', path: `/code/project-${i}`, createdAt: old, lastOpenedAt: old });
    sessions[`s${i}`] = makeSession({ id: `s${i}`, projectId: `p${i}`, title: `Chat ${i}`, lastEventAt: i < active ? now - i * 1000 : old, lastActivityAt: i < active ? now - i * 1000 : old });
  }
  return { projects, sessions };
}

describe('ticket 76 stable order', () => {
  it('merge keeps current places, drops leavers and inserts newcomers at their wanted place (appended while held)', () => {
    expect(merge(['a', 'b', 'c'], ['c', 'b', 'a'], false)).toEqual(['a', 'b', 'c']);
    expect(merge(['a', 'b', 'c'], ['b', 'c'], false)).toEqual(['b', 'c']);
    expect(merge(['a', 'b'], ['n', 'a', 'b'], false)).toEqual(['n', 'a', 'b']);
    expect(merge(['a', 'b'], ['n', 'a', 'b'], true)).toEqual(['a', 'b', 'n']);
  });
  it('a re-sort of rows that stayed waits while held, then applies when the hold ends (ticket 653); without a hold, after the idle delay', () => {
    vi.useFakeTimers();
    let held = true;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(SidebarHold.Provider, { value: held }, children);
    const { result, rerender } = renderHook(({ w }) => useStableOrder(w), { initialProps: { w: ['a', 'b', 'c'] }, wrapper });
    rerender({ w: ['c', 'a', 'b'] });
    act(() => { vi.advanceTimersByTime(LISTS.resortIdleMs * 3); });
    expect(result.current).toEqual(['a', 'b', 'c']); // held: nothing moves under the pointer
    held = false;
    // ticket 653: the hold itself waited the idle delay after the pointer left, so its release applies the order at once (no second wait).
    rerender({ w: ['c', 'a', 'b'] });
    expect(result.current).toEqual(['c', 'a', 'b']);
    // a change while nothing holds still waits the delay once
    rerender({ w: ['b', 'c', 'a'] });
    expect(result.current).toEqual(['c', 'a', 'b']);
    act(() => { vi.advanceTimersByTime(LISTS.resortIdleMs); });
    expect(result.current).toEqual(['b', 'c', 'a']);
    vi.useRealTimers();
  });
});

describe('ticket 76 sections', () => {
  it('Pinned in manual order; Active = open here/anywhere, waiting, working or recent; capped; sorted by activity not clicks', () => {
    const s = seed(40, 20);
    s.projects.p30 = { ...s.projects.p30!, pinned: true, pinRank: 2 };
    s.projects.p31 = { ...s.projects.p31!, pinned: true, pinRank: 1 };
    const out = sidebarSections({ ...s, pendingArchive: {}, attention: [makeAttention({ projectId: 'p35', sessionId: 's35', kind: 'permission' })] },
      { here: new Set(['p39']), anywhere: new Set(['p38']) }, now, opts);
    expect(out.pinned.map((i) => i.project.id)).toEqual(['p31', 'p30']);
    const ids = out.active.map((i) => i.project.id);
    expect(ids).toContain('p39'); // open in this window: always listed
    expect(ids).toContain('p35'); // waiting on you: always listed
    expect(ids.length).toBe(LISTS.sidebarActiveProjects);
    expect(out.total).toBe(40);
    // A click (project.open bumps lastOpenedAt) never changes the order.
    const clicked = { ...s.projects, p5: { ...s.projects.p5!, lastOpenedAt: now + 1000 } };
    const again = sidebarSections({ ...s, projects: clicked, pendingArchive: {}, attention: [] }, { here: new Set(), anywhere: new Set() }, now, opts);
    const before = sidebarSections({ ...s, pendingArchive: {}, attention: [] }, { here: new Set(), anywhere: new Set() }, now, opts);
    expect(again.active.map((i) => i.project.id)).toEqual(before.active.map((i) => i.project.id));
  });
  it('a project with 300 chats lists pinned + at most the cap, keeping the one in front and waiting ones', () => {
    const chats = Array.from({ length: 300 }, (_, i) => makeSession({ id: `c${i}`, projectId: 'p1', lastEventAt: now - i * 60_000, lastActivityAt: now - i * 60_000, pinned: i === 250 }));
    chats[299] = { ...chats[299]!, status: 'needs_you' };
    const attention = [makeAttention({ sessionId: 'c299', projectId: 'p1', kind: 'permission' })];
    const out = chatSections(chats, { sessions: Object.fromEntries(chats.map((x) => [x.id, x])), attention }, 'c200', { cap: CHAT_LIST.perProject });
    expect(out.pinned.map((x) => x.id)).toEqual(['c250']);
    expect(out.active.length).toBe(CHAT_LIST.perProject);
    expect(out.active.map((x) => x.id)).toEqual(expect.arrayContaining(['c200', 'c299']));
    expect(out.total).toBe(300);
    // ticket 563: every chat has a row or a fold: pinned + listed + more + parked is all of them.
    expect(out.pinned.length + out.active.length + out.more.length + out.parked.length).toBe(300);
  });
});



describe('ticket 112 All chats page (in the window, never a modal)', () => {
  it('chats with no project are on the same page, under No project', () => {
    const s = seed(1, 1);
    s.projects.q1 = makeProject({ id: 'q1', name: 'hi', kind: 'sandbox' });
    s.sessions.qs = makeSession({ id: 'qs', projectId: 'q1', title: 'hi' });
    renderWithIdx(<AllChatsPage />, { state: { ...ready, ...s, view: 'chats', chatsFor: null } });
    expect(screen.getByRole('region', { name: 'All chats' })).toBeInTheDocument();
    expect(document.querySelector('[data-all-chat="qs"]')).not.toBeNull();
  });
});

describe('ticket 76 verifier fixes', () => {
  it('quick chats are ordered by activity, never by the last click (lastOpenedAt)', async () => {
    const { sidebarChats } = await import('../store/selectors');
    const projects = {
      a: makeProject({ id: 'a', kind: 'sandbox', createdAt: 1, lastOpenedAt: 1 }),
      b: makeProject({ id: 'b', kind: 'sandbox', createdAt: 1, lastOpenedAt: now + 5000 }), // just clicked
    };
    const sessions = { sa: makeSession({ id: 'sa', projectId: 'a', lastEventAt: now, lastActivityAt: now }), sb: makeSession({ id: 'sb', projectId: 'b', lastEventAt: now - 60_000, lastActivityAt: now - 60_000 }) };
    expect(sidebarChats({ projects, sessions, pendingArchive: {} }).map((r) => r.project.id)).toEqual(['a', 'b']);
  });
});
