import { describe, expect, it } from 'vitest';
import type { BrowserTab } from '../host/preload';
import { makeAttention, makePermission, makeSession } from '../test/fixtures';
import { browserRows, chatRows, finishedChats, idleMs, panelTerminals } from './model';

const NOW = 1_000_000_000;
const facts = (sessions: ReturnType<typeof makeSession>[], over: Record<string, unknown> = {}) => ({
  sessions: Object.fromEntries(sessions.map((s) => [s.id, s])), attention: [], permissions: [], pendingArchive: {}, snoozes: {}, activeSessionByProject: {} as Record<string, string | null>, terminals: {}, ...over,
}) as never;

describe('ticket 598: finished chats', () => {
  const idle = makeSession({ id: 'idle', projectId: 'p1', lastEventAt: NOW - 5000 });
  const older = makeSession({ id: 'older', projectId: 'p1', lastEventAt: NOW - 9000 });
  it('lists idle chats of the project, oldest activity first', () => {
    expect(finishedChats(facts([idle, older]), 'p1').map((x) => x.id)).toEqual(['older', 'idle']);
  });
  it('leaves out working, waiting, pinned, put-away, archived, shell, other-project and the chat in front', () => {
    const all = [idle,
      makeSession({ id: 'work', projectId: 'p1', status: 'working' }),
      makeSession({ id: 'wait', projectId: 'p1' }),
      makeSession({ id: 'pin', projectId: 'p1', pinned: true }),
      makeSession({ id: 'snz', projectId: 'p1' }),
      makeSession({ id: 'arc', projectId: 'p1', archived: true }),
      makeSession({ id: 'sh', projectId: 'p1', kind: 'shell' }),
      makeSession({ id: 'other', projectId: 'p2' }),
      makeSession({ id: 'front', projectId: 'p1' }),
    ];
    const f = facts(all, {
      attention: [makeAttention({ sessionId: 'wait', projectId: 'p1', kind: 'question' })],
      permissions: [makePermission({ sessionId: 'wait' })],
      snoozes: { snz: { sessionId: 'snz', wakeAt: null } },
      activeSessionByProject: { p1: 'front' },
    });
    expect(finishedChats(f, 'p1').map((x) => x.id)).toEqual(['idle']);
  });
});

describe('ticket 598: Open now rows', () => {
  it('a chat row says its idle age; a closable one is a finished chat', () => {
    const f = facts([makeSession({ id: 'a', projectId: 'p1', lastEventAt: NOW - 60_000 }), makeSession({ id: 'b', projectId: 'p1', status: 'working', lastEventAt: NOW - 1000 })]);
    const rows = chatRows(f, 'p1', NOW);
    expect(rows.map((r) => [r.id, r.idleMs, r.closable])).toEqual([['b', 1000, false], ['a', 60_000, true]]);
  });
  it('a put-away chat is not listed', () => {
    expect(chatRows(facts([makeSession({ id: 'a', projectId: 'p1' })], { snoozes: { a: { sessionId: 'a', wakeAt: null } } }), 'p1', NOW)).toEqual([]);
  });
  it('a browser tab that never loaded has no age (never 0)', () => {
    const tab = (id: string, loadedAt: number | null) => ({ id, url: `https://x/${id}`, title: '', loadedAt } as unknown as BrowserTab);
    const rows = browserRows([tab('t1', NOW - 120_000), tab('t2', null)], 'New tab', NOW);
    expect(rows.map((r) => [r.label, r.idleMs, r.ageKind])).toEqual([['https://x/t1', 120_000, 'loaded'], ['https://x/t2', null, 'none']]);
    expect(idleMs(0, NOW)).toBeNull();
    expect(idleMs(NOW + 5, NOW)).toBe(0);
  });
  it("a chat's own terminal is not a panel terminal", () => {
    const s = { terminals: { p1: [{ id: 't1' }, { id: 't2', inChat: true as const }] } };
    expect(panelTerminals(s as never, 'p1').map((t) => t.id)).toEqual(['t1']);
  });
});
