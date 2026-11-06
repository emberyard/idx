import { describe, expect, it } from 'vitest';
import type { Session } from '@idx/protocol/schemas';
import { boardRows, handoffText, laneOf, summaryText } from './model';

const session = (over: Partial<Session>): Session => ({
  id: 's', projectId: 'p', profileId: 'a', kind: 'claude', title: 'Fix the board', status: 'idle',
  createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
});

describe('board', () => {
  it('puts a waiting chat ahead of a working one', () => {
    const rows = boardRows({
      now: 120_000,
      waiting: new Set(['w']),
      projectName: () => 'IDX',
      sessions: [
        session({ id: 'q', status: 'done', updatedAt: 90_000, title: 'Done' }),
        session({ id: 'g', status: 'working', updatedAt: 100_000, title: 'Run' }),
        session({ id: 'w', status: 'idle', updatedAt: 50_000, title: 'Ask' }),
      ],
    });
    expect(rows.map((r) => r.lane)).toEqual(['needs', 'working', 'quiet']);
    expect(rows[0]?.title).toBe('Ask');
  });

  it('drops archived chats and writes a handoff without a path', () => {
    const rows = boardRows({
      now: 10_000,
      waiting: new Set(),
      projectName: (id) => (id === 'p' ? 'IDX' : ''),
      sessions: [session({ archived: true }), session({ labels: { branch: 'feat/board', did: { files: 2, add: 10, del: 1 } } })],
    });
    expect(rows).toHaveLength(1);
    const text = handoffText(rows[0]!);
    expect(text).toContain('Branch: feat/board');
    expect(text).not.toMatch(/Users\//);
    expect(summaryText(rows[0]!)).toContain('2 files');
  });

  it('treats an error as needs you', () => {
    expect(laneOf('error', false)).toBe('needs');
    expect(laneOf('working', false)).toBe('working');
  });
});
