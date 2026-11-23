import { describe, expect, it } from 'vitest';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Attention, Project, Session } from '@idx/protocol/schemas';
import { attentionLoad, needsYou } from '../src/index.ts';

// Ticket 1382: after a Mac restart, a chat that carried on is under Working as usual; one that could not (the Mac says why in `held`),
// or one waiting for your answer, is under Needs you with Continue.
const project = { id: 'p', name: 'p', path: '/x/p', kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1, ...over } as unknown as Session);

describe('restart rows on the phone (ticket 1382)', () => {
  const sessions = {
    carried: session('carried', { status: 'working' }),
    pending: session('pending', { restartInterrupt: { at: 5, was: 'working' } }), // the Mac is still about to carry it on
    held: session('held', { restartInterrupt: { at: 6, was: 'working', held: 'app-loop' } }),
    waiting: session('waiting', { restartInterrupt: { at: 7, was: 'waiting' } }),
    gone: session('gone', { archived: true, restartInterrupt: { at: 8, was: 'working', held: 'stale' } }),
  };
  it('a chat that could not carry on, or waits for you, is under Needs you; one about to carry on and one that did are not', () => {
    const rows = needsYou({ attention: [], sessions, projects: [project] });
    expect(rows.map((r) => [r.session.id, r.why]).sort()).toEqual([['held', 'restart'], ['waiting', 'restart']]);
    expect(rows[0]!.item.summary).toBe(PHONE_WEB.copy.needs.restart);
    expect(attentionLoad({ attention: [], sessions, projects: [project] }).count).toBe(2);
  });
  it('an open approval on the same chat wins (one row, the approval)', () => {
    const attention = [{ sessionId: 'waiting', projectId: 'p', kind: 'permission', since: 9 } as unknown as Attention];
    const rows = needsYou({ attention, sessions, projects: [project] });
    expect(rows.find((r) => r.session.id === 'waiting')?.why).toBe('approval');
    expect(rows.filter((r) => r.session.id === 'waiting')).toHaveLength(1);
  });
});
