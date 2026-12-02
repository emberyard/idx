import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localDay, type ActivityQuery, type ActivityResult } from '@idx/protocol/observability';
import { openDatabase, type Db } from '../src/db/database.js';
import { ledgerActivity, type LedgerActivityDeps } from '../src/usage/ledger-activity.js';
import { LastingUsage } from '../src/usage/lasting-usage.js';
import { MessageLedger, type MessageRowInput } from '../src/usage/message-ledger.js';

// IDX-1595: the Activity > Usage tab's one question over the per-reply ledger. Hand-written fixtures only; no real database is read.
// Times are LOCAL (the day boundary is the person's midnight), so the fixtures are built with local-time dates.
const at = (d: number, h = 12, m = 0, s = 0, ms = 0): number => new Date(2026, 10, d, h, m, s, ms).getTime(); // 2026-11-<d>, local
const NOW = at(30);
let db: Db;
let ledger: MessageLedger;
beforeEach(() => { db = openDatabase(':memory:'); db.pragma('foreign_keys = OFF'); ledger = new MessageLedger({ db, now: () => NOW, enabled: () => true, log: () => undefined }); });
afterEach(() => { db.close(); });

const deps = (extra: Partial<LedgerActivityDeps> = {}): LedgerActivityDeps => ({ db, now: () => NOW, ...extra });
const reply = (key: string, ts: number, o: Partial<MessageRowInput> = {}): MessageRowInput => ({ key, ts, agent: 'claude', model: 'claude-opus-5-5', inTokens: 5, outTokens: 100, cacheWriteTokens: 200, cacheReadTokens: 3000, source: 'file', chatId: 'c1', projectId: 'p1', accountId: 'acct', ...o });
const ask = (p: Partial<Parameters<typeof ledgerActivity>[1]> = {}, d: LedgerActivityDeps = deps()) => ledgerActivity(d, { from: at(1, 0), to: at(30, 0), groupBy: 'cli', scope: 'mac', ...p });

describe('one reply on several lines counts once', () => {
  it('three stored lines of one reply are one reply with the finished output; the older source would count three', async () => {
    ledger.upsert(reply('claude:m1', at(3), { outTokens: 1 }));
    ledger.upsert(reply('claude:m1', at(3, 12, 0, 1), { outTokens: 1 }));
    ledger.upsert(reply('claude:m1', at(3, 12, 0, 2), { outTokens: 120 }));
    ledger.upsert(reply('claude:m2', at(4), { outTokens: 40 }));
    const r = await ask();
    expect(r.totals).toMatchObject({ turns: 2, out: 160, chats: 1 });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ key: 'claude', turns: 2, out: 160 });
    // 5+200+3000 per reply read, two replies
    expect(r.totals.inTotal).toBe(2 * 3205);
    expect(r.totals.cacheRead).toBe(6000);
  });

  it('groups by agent, model, project, account and chat; a figure no reply reported is null, never 0', async () => {
    ledger.upsert(reply('claude:a', at(3)));
    ledger.upsert(reply('claude:b', at(3, 13), { model: 'claude-sonnet-5-5', projectId: 'p2', chatId: 'c2', accountId: 'acct2' }));
    ledger.upsert({ key: 'app:grok:t1', ts: at(3, 14), agent: 'grok', model: 'grok-x', source: 'app', chatId: 'c3', projectId: null, accountId: 'acct' });
    for (const [groupBy, keys] of [['cli', ['claude', 'grok']], ['model', ['claude-opus-5-5', 'claude-sonnet-5-5', 'grok-x']], ['project', ['', 'p1', 'p2']], ['account', ['acct', 'acct2']], ['chat', ['c1', 'c2', 'c3']]] as const) {
      const r = await ask({ groupBy });
      expect(r.rows.map((x) => x.key).sort(), groupBy).toEqual([...keys]);
      expect(r.totals.turns).toBe(3);
    }
    const g = (await ask({ groupBy: 'cli' })).rows.find((x) => x.key === 'grok')!;
    expect(g).toMatchObject({ turns: 1, out: null, inTotal: null, costCliUsd: null, unpricedTurns: 1 });
    expect((await ask()).ledger.notReportedBy).toEqual(['grok']);
  });

  it('names come from the tables, looked up for the groups on show only', async () => {
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'Alpha', '/x/p1', 'repo', 1, 1)`).run();
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('c1', 'p1', 'personal', 'claude', 'Fix the thing', 'idle', 1, 1, 1)`).run();
    ledger.upsert(reply('claude:a', at(3)));
    ledger.upsert(reply('claude:o', at(3, 13), { chatId: null, outsideKey: 'claude:native-1', projectId: null }));
    const proj = await ask({ groupBy: 'project' });
    expect(proj.rows.find((x) => x.key === 'p1')).toMatchObject({ label: 'Alpha', projectId: 'p1', projectName: 'Alpha' });
    const chats = await ask({ groupBy: 'chat' }, deps({ describeOutside: (agent, id) => (agent === 'claude' && id === 'native-1' ? { id: 'past-1', title: 'Saved one' } : undefined) }));
    expect(chats.rows.find((x) => x.key === 'c1')).toMatchObject({ label: 'Fix the thing', projectName: 'Alpha', status: 'idle' });
    expect(chats.rows.find((x) => x.key === 'outside:claude:native-1')).toMatchObject({ outside: true, label: 'Saved one', openId: 'past-1' });
  });

  it('scope app leaves out saved chats outside the app; mac counts both; filters narrow (\'\' = not recorded)', async () => {
    ledger.upsert(reply('claude:a', at(3)));
    ledger.upsert(reply('claude:o', at(3, 13), { chatId: null, outsideKey: 'claude:n', projectId: null }));
    expect((await ask({ scope: 'app' })).totals.turns).toBe(1);
    expect((await ask({ scope: 'mac' })).totals).toMatchObject({ turns: 2, chats: 2 });
    expect((await ask({ scope: 'mac', projectId: [''] })).totals.turns).toBe(1);
    expect((await ask({ scope: 'mac', projectId: ['p1'], cli: ['claude'], model: ['claude-opus-5-5'], accountId: ['acct'] })).totals.turns).toBe(1);
    expect((await ask({ scope: 'mac', cli: ['grok'] })).totals.turns).toBe(0);
  });
});

describe('range edges, in local time', () => {
  it('a reply a millisecond before local midnight is the earlier day; the end is exclusive; the days are the local days', async () => {
    ledger.upsert(reply('claude:late', at(5, 23, 59, 59, 999)));
    ledger.upsert(reply('claude:mid', at(6, 0, 0, 0, 0)));
    ledger.upsert(reply('claude:next', at(6, 0, 0, 0, 1)));
    expect(localDay(at(5, 23, 59, 59, 999))).toBe('2026-11-05');
    const five = await ask({ from: at(5, 0), to: at(6, 0), groupBy: 'cli' });
    expect(five.totals.turns).toBe(1);
    expect(five.days).toEqual([{ day: '2026-11-05', cli: 'claude', out: 100, turns: 1, costCliUsd: expect.any(Number) }]);
    const six = await ask({ from: at(6, 0), to: at(7, 0) });
    expect(six.totals.turns).toBe(2);
    expect(six.days.map((x) => x.day)).toEqual(['2026-11-06']);
    const both = await ask({ from: at(5, 0), to: at(7, 0) });
    expect(both.days.map((x) => [x.day, x.turns])).toEqual([['2026-11-05', 1], ['2026-11-06', 2]]);
    expect(both.ledger).toMatchObject({ coveredFrom: '2026-11-05', coveredTo: '2026-11-06' });
  });

  it('many replies in one millisecond across a slice edge are all counted', async () => {
    const rows: MessageRowInput[] = [];
    for (let i = 0; i < 2500; i++) rows.push(reply(`claude:same${i}`, at(8, 10)));
    for (let i = 0; i < 100; i++) rows.push(reply(`claude:later${i}`, at(8, 11)));
    ledger.upsertMany(rows);
    expect((await ask()).totals.turns).toBe(2600);
  });
});

describe('Lifetime and coverage', () => {
  it('from the first reply to now covers every reply; a range that starts earlier says where the record begins; nothing is invented before it', async () => {
    ledger.upsert(reply('claude:first', at(10)));
    ledger.upsert(reply('claude:last', at(20)));
    const life = await ask({ from: at(10, 0), to: NOW + 1 });
    expect(life.totals.turns).toBe(2);
    expect(life.ledger).toMatchObject({ firstRowAt: at(10), notRecordedBefore: null, coveredFrom: '2026-11-10', coveredTo: '2026-11-20', older: null });
    const wide = await ask({ from: at(1, 0), to: NOW + 1 });
    expect(wide.ledger.notRecordedBefore).toBe('2026-11-10');
    expect(wide.totals.turns).toBe(2);
  });

  it('an empty ledger: nothing counted, no first reply, and the totals are null, not 0', async () => {
    const r = await ask();
    expect(r.totals).toMatchObject({ turns: 0, out: null, inTotal: null, costCliUsd: null });
    expect(r.ledger).toMatchObject({ firstRowAt: null, notRecordedBefore: null, coveredFrom: null });
  });

  it('the older source is a separate line: before the record began, and agents the ledger holds no reply of; never added to the ledger totals', async () => {
    ledger.upsert(reply('claude:a', at(10)));
    const asked: ActivityQuery[] = [];
    const old = (q: ActivityQuery): ActivityResult => {
      asked.push(q);
      const empty = { turns: 0, chats: 0, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null, costCliUsd: null, unpricedTurns: 0, durationMs: null, errorChats: 0 };
      const row = (key: string, turns: number, out: number) => ({ ...empty, key, label: null, lastTs: 0, turns, chats: 1, out, costCliUsd: 2 });
      // Before the record began: claude 5 and grok 3. After: claude (held by the ledger, left out) and grok 4.
      const rows = q.untilMs !== undefined && q.untilMs <= at(10, 0) ? [row('claude', 5, 500), row('grok', 3, 30)] : [row('claude', 9, 900), row('grok', 4, 40)];
      return { rows, rowCount: rows.length, totals: empty, previous: null, days: [], options: { cli: [], project: [], model: [] }, coverage: { rows: 0, since: null, imported: 0 } };
    };
    const r = await ask({ from: at(1, 0), to: NOW }, deps({ older: old }));
    expect(r.totals.turns).toBe(1); // the ledger's own figure only
    expect(r.ledger.notRecordedBefore).toBe('2026-11-10');
    expect(r.ledger.older).toMatchObject({ replies: 5 + 3 + 4, out: 500 + 30 + 40, agents: ['claude', 'grok'], until: at(10, 0) });
    // A range wholly inside the record asks the older source only for agents the ledger lacks.
    const inside = await ask({ from: at(10, 0), to: NOW }, deps({ older: old }));
    expect(inside.ledger.older).toMatchObject({ replies: 4, agents: ['grok'] });
    // A failing older source leaves the line out; it never fails the answer.
    const broken = await ask({}, deps({ older: () => { throw new Error('no'); } }));
    expect(broken.ledger.older).toBeNull();
    expect(asked.length).toBeGreaterThan(0);
  });

  it('plan and pay-per-token replies are told apart by the host account lookup; an unknown account is a plan', async () => {
    ledger.upsert(reply('claude:a', at(3), { accountId: 'plan1' }));
    ledger.upsert(reply('claude:b', at(3, 13), { accountId: 'api1' }));
    ledger.upsert(reply('claude:c', at(3, 14), { accountId: null }));
    const r = await ask({}, deps({ metered: (id) => (id === 'api1' ? true : id === 'plan1' ? false : undefined) }));
    expect(r.ledger).toMatchObject({ planReplies: 2, meteredReplies: 1 });
  });
});

describe('the kept answer', () => {
  it('is reused until a reply is written, then asked again', async () => {
    const lasting = new LastingUsage({ ledger, scan: {} as never, archive: {} as never, resets: {} as never, now: () => NOW, archiveOn: () => true, exportDir: () => '' });
    ledger.upsert(reply('claude:a', at(3)));
    const p = { from: at(1, 0), to: at(30, 0), groupBy: 'cli' as const, scope: 'mac' as const };
    const a = await lasting.activity(p);
    expect(await lasting.activity(p)).toBe(a);
    ledger.upsert(reply('claude:b', at(4)));
    const b = await lasting.activity(p);
    expect(b).not.toBe(a);
    expect(b.totals.turns).toBe(2);
  });
});
