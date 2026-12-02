import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lastStallLine, stallNote, tailOf } from './stall-note';

/** IDX-1601: the desktop's kill line carries the host's own stall line (read from its log) and the calls this app waits on. */
const line = (ts: string, msg: string): string => JSON.stringify({ ts, level: 'warn', component: 'host', msg });
const NOW = Date.parse('2026-12-02T14:54:18.000Z');

describe('stall note', () => {
  it('finds the newest stall line inside the lookback and ignores older ones and other lines', () => {
    const text = [
      line('2026-12-02T14:40:00.000Z', 'event loop blocked for over 2.0 s inside worktree.copies'),
      line('2026-12-02T14:54:02.000Z', 'event loop blocked for over 2.0 s inside usage.activity'),
      line('2026-12-02T14:54:10.000Z', 'chat budget: up to 40 live'),
      '{"cut line',
    ].join('\n');
    expect(lastStallLine(text, NOW)).toBe('event loop blocked for over 2.0 s inside usage.activity');
    expect(lastStallLine(line('2026-12-02T14:40:00.000Z', 'event loop blocked for over 2.0 s inside x'), NOW)).toBeNull();
    expect(lastStallLine('', NOW)).toBeNull();
  });

  it('reads only the end of a big log, and says so when there is no stall line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-stall-'));
    const file = join(dir, 'host.jsonl');
    writeFileSync(file, `${line('2026-12-02T14:54:02.000Z', 'event loop blocked for over 2.0 s inside usage.activity')}\n${'x'.repeat(200_000)}\n`);
    expect(tailOf(file, 1000).length).toBeLessThanOrEqual(1000);
    expect(stallNote(file, '', NOW)).toBe('the host wrote no stall line in the last 2 minutes');
    writeFileSync(file, `${line('2026-12-02T14:54:02.000Z', 'event loop blocked for over 2.0 s inside usage.activity')}\n`);
    expect(stallNote(file, 'project.list 9.0 s', NOW)).toBe('the host said: event loop blocked for over 2.0 s inside usage.activity; this app was waiting on project.list 9.0 s');
    expect(stallNote(join(dir, 'missing.jsonl'), '', NOW)).toBe('the host wrote no stall line in the last 2 minutes');
    rmSync(dir, { recursive: true, force: true });
  });
});
