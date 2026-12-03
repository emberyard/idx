import { describe, expect, it } from 'vitest';
import { cpus, loadavg } from 'node:os';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { isProjectBusy, projectChats, projectSummary } from './selectors';
import { waitingChats, waitingCount } from './needsYou';
import { attentionByProject } from './attention';

// IDX-1622: the sidebar asks the same questions once per project (60 projects open, 3,000 chats). They must read the chats once per change, give the answer a
// plain pass over every chat gives, and stay inside one short turn of the page.
const PROJECTS = 60;
const CHATS = 3_000;
const BUDGET_MS = 60;
const busyMac = (): boolean => loadavg()[0]! > cpus().length * 1.2;

function world() {
  const projects = Object.fromEntries(Array.from({ length: PROJECTS }, (_, i) => [`p${i}`, makeProject({ id: `p${i}`, name: `proj-${i}`, kind: 'repo' })]));
  const sessions = Object.fromEntries(Array.from({ length: CHATS }, (_, i) => {
    const status = i % 97 === 0 ? 'working' : i % 211 === 5 ? 'error' : 'idle';
    return [`c${i}`, makeSession({ id: `c${i}`, projectId: `p${i % PROJECTS}`, status: status as never, createdAt: 1_000 + i, lastEventAt: 5_000 + i, ...(i % 40 === 0 ? { pinned: true } : {}), ...(i % 500 === 7 ? { archived: true } : {}) })];
  }));
  const attention = [
    ...Array.from({ length: 15 }, (_, k) => makeAttention({ sessionId: `c${5 + 211 * k}`, projectId: `p${(5 + 211 * k) % PROJECTS}`, kind: 'error', since: 10 + k })),
    ...Array.from({ length: 10 }, (_, k) => makeAttention({ sessionId: `c${300 + k}`, projectId: `p${(300 + k) % PROJECTS}`, kind: 'permission', since: 50 + k })),
    ...Array.from({ length: 30 }, (_, k) => makeAttention({ sessionId: `c${900 + k}`, projectId: `p${(900 + k) % PROJECTS}`, kind: 'done', since: 80 + k })),
  ];
  const permissions = { c1000: [makePermission({ id: 'r1', sessionId: 'c1000', ts: 3 })] };
  return { projects, sessions, attention, permissions, pendingArchive: { c2: true as const } as Record<string, true> };
}

describe('the sidebar questions at 60 projects and 3,000 chats', () => {
  it('give the answer of a plain pass over every chat', () => {
    const s = world();
    const all = waitingChats(s);
    const naive = Object.values(s.sessions).filter((x) => !x.archived && !s.pendingArchive[x.id as never] && x.kind !== 'shell').map((x) => x.id);
    expect(all.length).toBeGreaterThan(20);
    expect(all.every((w) => naive.includes(w.sessionId))).toBe(true);
    for (const id of ['p5', 'p0', 'p17']) {
      expect(waitingChats(s, [id]).map((w) => w.sessionId)).toEqual(all.filter((w) => w.projectId === id).map((w) => w.sessionId));
      expect(waitingCount(s, [id])).toBe(all.filter((w) => w.projectId === id).length);
    }
    expect(waitingChats(s, ['p1', 'p2']).map((w) => w.sessionId)).toEqual(all.filter((w) => w.projectId === 'p1' || w.projectId === 'p2').map((w) => w.sessionId));
    expect(projectChats(s, 'p3').map((x) => x.id)).toEqual(Object.values(s.sessions).filter((x) => x.projectId === 'p3' && !x.archived && !s.pendingArchive[x.id as never]).sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.lastActivityAt ?? b.createdAt) - (a.lastActivityAt ?? a.createdAt) || b.createdAt - a.createdAt).map((x) => x.id));
    // a new store state is a new answer
    const next = { ...s, attention: [...s.attention, makeAttention({ sessionId: 'c1', projectId: 'p1', kind: 'permission', since: 1 })] };
    expect(waitingCount(next)).toBe(waitingCount(s) + 1);
    expect(waitingCount(s)).toBe(all.length);
  });

  it('one change costs one short pass, however many project rows ask', () => {
    const limit = busyMac() ? BUDGET_MS * 4 : BUDGET_MS;
    const times: number[] = [];
    for (let rep = 0; rep < 5; rep++) {
      const s = world(); // a fresh state each time: nothing kept from before
      const t0 = performance.now();
      for (const p of Object.values(s.projects)) {
        projectSummary(s as never, p);
        isProjectBusy(s as never, p.id);
        waitingCount(s, [p.id]);
        projectChats(s, p.id);
      }
      attentionByProject({ sessions: s.sessions, pendingArchive: s.pendingArchive, waiting: new Map(waitingChats(s).map((w) => [w.sessionId, w])), unread: new Set(), parked: {} });
      times.push(performance.now() - t0);
    }
    const best = Math.min(...times);
    console.log(`60 project rows, 3,000 chats, one change: ${Math.round(best * 10) / 10} ms`);
    expect(best).toBeLessThan(limit);
  });
});
