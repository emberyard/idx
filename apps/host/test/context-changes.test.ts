import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTEXT_CHANGES } from '@idx/protocol/config';
import { ContextSnapshot } from '@idx/protocol/schemas';
import { ContextChanges } from '../src/context/context-changes.js';
import { makeTestEnv } from './helpers.js';

describe('IDX-757 context snapshots', () => {
  it('stores the current and previous reading, keeps the compaction summary, and stops when the switch is off', async () => {
    const env = makeTestEnv();
    const dir = mkdtempSync(join(tmpdir(), 'idx-ctx-'));
    const file = join(dir, 'CLAUDE.md');
    writeFileSync(file, 'a\n');
    let allowed = true;
    let now = 1_000;
    let summary: string | null = null;
    let slices = true;
    const svc = new ContextChanges({
      db: env.deps.db, now: () => now, log: () => undefined,
      allowed: () => allowed,
      tokens: () => ({ used: 40_000, max: 200_000 }),
      map: async () => (slices ? {
        sessionId: 's1', cli: 'claude', level: 'breakdown', takenAt: now, usedTokens: now === 1000 ? 40_000 : 46_100, maxTokens: 200_000,
        slices: [
          { key: 'messages', tokens: now === 1000 ? 10_000 : 16_100 },
          { key: 'skills', tokens: now === 1000 ? 1000 : 3200, items: now === 1000 ? [{ name: 'explain', tokens: 1000 }] : [{ name: 'explain', tokens: 1000 }, { name: 'review', tokens: 2200 }] },
          { key: 'rules', tokens: 500, items: [{ name: file, tokens: 500 }] },
        ],
      } : null),
      memoryIds: () => ['m1'],
      summary: async () => summary,
      cli: () => 'claude',
    });
    expect(await svc.take('s1', 'turn')).toBe(true);
    expect(svc.view('s1')?.diff?.hasPrevious).toBe(false);
    writeFileSync(file, 'a\nb\n');
    now = 2_000;
    summary = 'Kept the skill review.';
    expect(await svc.take('s1', 'compaction')).toBe(true);
    const view = svc.view('s1')!;
    expect(view.previous?.at).toBe(1000);
    expect(view.current?.compactionSummary).toBe('Kept the skill review.');
    expect(view.diff?.filesEdited).toEqual([file]);
    expect(view.diff?.slices.find((s) => s.key === 'skills')?.added).toEqual(['review']);
    expect(ContextSnapshot.safeParse(view.current).success).toBe(true);
    now = 3_000;
    await svc.take('s1', 'turn');
    const kept = env.deps.db.prepare('SELECT COUNT(*) AS n FROM context_snapshots WHERE session_id = ?').get('s1') as { n: number };
    expect(kept.n).toBe(CONTEXT_CHANGES.keep);
    allowed = false;
    expect(svc.view('s1')).toBeNull();
    expect(await svc.take('s1', 'turn')).toBe(false);
    slices = false;
    allowed = true;
    now = 4_000;
    summary = null;
    await svc.take('s1', 'turn');
    expect(svc.view('s1')?.current?.slices).toBeNull();
    env.cleanup();
  });

  it('two snapshots taken in the same millisecond both stay, so the previous reading is still there', async () => {
    const env = makeTestEnv();
    const svc = new ContextChanges({
      db: env.deps.db, now: () => 5_000, log: () => undefined,
      allowed: () => true,
      tokens: () => ({ used: 1, max: 2 }),
      map: async () => null,
      memoryIds: () => [],
      summary: async () => null,
      cli: () => 'claude',
    });
    expect(await svc.take('s1', 'turn')).toBe(true);
    expect(await svc.take('s1', 'compaction')).toBe(true);
    const rows = env.deps.db.prepare('SELECT COUNT(*) AS n FROM context_snapshots WHERE session_id = ?').get('s1') as { n: number };
    expect(rows.n).toBe(2);
    expect(svc.view('s1')?.previous?.reason).toBe('turn');
    expect(svc.view('s1')?.current?.reason).toBe('compaction');
    env.cleanup();
  });

  it('IDX-1834: an ordinary turn never re-reads the session file for the compaction summary, and carries the last one forward', async () => {
    const env = makeTestEnv();
    let reads = 0;
    let now = 1_000;
    const svc = new ContextChanges({
      db: env.deps.db, now: () => now, log: () => undefined,
      allowed: () => true,
      tokens: () => ({ used: 1, max: 2 }),
      map: async () => null,
      memoryIds: () => [],
      summary: async () => { reads += 1; return 'Kept the plan.'; },
      cli: () => 'claude',
    });
    await svc.take('s1', 'compaction');
    expect(reads).toBe(1);
    for (let i = 0; i < 20; i++) { now += 10; await svc.take('s1', 'turn'); }
    expect(reads).toBe(1);
    expect(svc.view('s1')?.current?.compactionSummary).toBe('Kept the plan.');
    env.cleanup();
  });
});
