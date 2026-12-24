import { describe, expect, it } from 'vitest';
import { makeAttention, makePermission, makeSession } from '../test/fixtures';
import { finishedChats, panelTerminals } from './model';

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

describe('ticket 598: panel terminals', () => {
  it("a chat's own terminal is not a panel terminal", () => {
    const s = { terminals: { p1: [{ id: 't1' }, { id: 't2', inChat: true as const }] } };
    expect(panelTerminals(s as never, 'p1').map((t) => t.id)).toEqual(['t1']);
  });
});
