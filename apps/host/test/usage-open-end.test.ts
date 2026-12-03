import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.js';
import { LastingUsage } from '../src/usage/lasting-usage.js';
import { LiveRecorder } from '../src/usage/live-record.js';
import { MessageLedger } from '../src/usage/message-ledger.js';

// IDX-1621: a reply a fake agent streams after the page's range was fixed is still counted when the range ends at the end of today.
const at = (d: number, h = 12, m = 0, s = 0): number => new Date(2026, 11, d, h, m, s).getTime();
let db: Db;
let now = at(3, 10);
beforeEach(() => { db = openDatabase(':memory:'); db.pragma('foreign_keys = OFF'); now = at(3, 10); });
afterEach(() => { db.close(); });

describe('a reply made just now', () => {
  it('is in the last 7 days, and in the record count, whether asked before or after it', async () => {
    const ledger = new MessageLedger({ db, now: () => now, enabled: () => true, log: () => undefined });
    const live = new LiveRecorder({ ledger, db, now: () => now });
    const usage = new LastingUsage({ ledger, scan: { start() {}, stop() {} } as never, archive: { start() {}, stop() {} } as never, resets: {} as never, now: () => now, archiveOn: () => false, exportDir: () => '/nonexistent' });
    const anchor = now; // the page opened here
    const week = (to: number) => ({ from: at(3 - 6, 0), to, groupBy: 'cli' as const, scope: 'app' as const, limit: 50 });
    expect((await usage.activity(week(at(4, 0)))).totals.turns).toBe(0);
    now = anchor + 5000;
    live.api({ id: 's1', kind: 'claude', projectId: 'p1', profileId: 'personal' }, { messageId: 'm1', model: 'claude-x', inputTokens: 1, outputTokens: 10 } as never);
    expect(ledger.count()).toBe(1);
    expect((await usage.activity(week(anchor + 1))).totals.turns).toBe(0); // the old end: the reply is after it
    expect((await usage.activity(week(at(4, 0)))).totals.turns).toBe(1); // the end of today
  });
});
