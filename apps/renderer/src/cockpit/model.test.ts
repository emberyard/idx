import { describe, expect, it } from 'vitest';
import type { Session } from '@idx/protocol/schemas';
import { ageLabel, boardRows, defaultScope, handoffText, isGenericStatus, laneOf, summaryText, visibleRows } from './model';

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
    expect(text).toContain('feat/board');
    expect(text).not.toMatch(/Users\//);
    expect(text).not.toMatch(/^Branch:/m);
    expect(text).not.toMatch(/Last ask/);
    expect(summaryText(rows[0]!)).toContain('2 files');
    expect(defaultScope(rows)).toBe('all');
  });

  it('opens on waiting when anything needs you, and keeps every settled chat', () => {
    const rows = boardRows({
      now: 10_000, waiting: new Set(['n']), projectName: () => 'P',
      reasons: { n: 'Allow the migration' },
      sessions: [
        session({ id: 'n', status: 'needs_you', title: 'Ask' }),
        session({ id: 'g', status: 'working', title: 'Run' }),
        ...Array.from({ length: 12 }, (_, i) => session({ id: `q${i}`, status: 'done', title: `Old ${i}`, updatedAt: i })),
      ],
    });
    expect(defaultScope(rows)).toBe('needs');
    expect(summaryText(rows[0]!)).toBe('Allow the migration');
    expect(visibleRows(rows, 'all').filter((r) => r.lane === 'quiet')).toHaveLength(12);
    expect(visibleRows(rows, 'needs').map((r) => r.id)).toEqual(['n']);
  });

  it('hides a status line that only repeats the lane', () => {
    const row = boardRows({ now: 10_000, waiting: new Set(), projectName: () => 'IDX', sessions: [session({ status: 'working', kind: 'claude' })] })[0]!;
    expect(isGenericStatus(row, summaryText(row))).toBe(true);
    expect(isGenericStatus(row, 'Compacting this chat.')).toBe(false);
  });

  it('treats an error as needs you', () => {
    expect(laneOf('error', false)).toBe('needs');
    expect(laneOf('working', false)).toBe('working');
  });

  it('shows the error preview and a singular file count', () => {
    const failed = boardRows({
      now: 10_000, waiting: new Set(), projectName: () => 'IDX',
      sessions: [session({ status: 'error', title: 'Lint the tokens', preview: 'The check failed on the colour step.' })],
    })[0]!;
    expect(summaryText(failed)).toBe('The check failed on the colour step.');
    const one = boardRows({
      now: 10_000, waiting: new Set(), projectName: () => 'IDX',
      sessions: [session({ status: 'done', title: 'Rename the copy', labels: { did: { files: 1, add: 4, del: 4 } } })],
    })[0]!;
    expect(summaryText(one)).toBe('1 file changed (+4 −4).');
    const said = boardRows({
      now: 10_000, waiting: new Set(), projectName: () => 'IDX',
      sessions: [session({ status: 'done', title: 'Rename the copy', preview: 'Settled yesterday.', labels: { did: { files: 1, add: 4, del: 4 } } })],
    })[0]!;
    expect(summaryText(said)).toBe('Settled yesterday.');
    const running = boardRows({
      now: 10_000, waiting: new Set(), projectName: () => 'IDX',
      sessions: [session({ status: 'working', title: 'Typecheck', preview: 'Running the project checks.', kind: 'cursor' })],
    })[0]!;
    expect(summaryText(running)).toBe('Running the project checks.');
    expect(handoffText(one)).toContain('1 file');
    expect(handoffText(one)).not.toContain('1 files');
  });

  it('writes ages as a compact unit', () => {
    expect(ageLabel(0, 30_000)).toBe('just now');
    expect(ageLabel(0, 2 * 60_000)).toBe('2m');
    expect(ageLabel(0, 3 * 60 * 60_000)).toBe('3h');
    expect(ageLabel(0, 4 * 24 * 60 * 60_000)).toBe('4d');
  });
});
