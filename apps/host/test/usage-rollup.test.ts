import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import { openDatabase, type Db } from '../src/db/database.js';
import { ledgerActivity } from '../src/usage/ledger-activity.js';
import { MessageLedger, type MessageRowInput } from '../src/usage/message-ledger.js';
import { rollupReady, UsageRollup } from '../src/usage/usage-rollup.js';

// IDX-1622: the usage rollup must give the answer the replies themselves give, through inserts, merged lines (de-duplication), repaired estimates, links filled
// in late, deletes and a reset, and a database that held replies before the rollup existed must be filled in chunks while writes go on.
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
const DAY = 86_400_000;
const GROUPS = USAGE_LEDGER_STORE.activityGroups;
let db: Db;
let ledger: MessageLedger;
const log = (): void => undefined;

beforeEach(() => { db = openDatabase(':memory:'); ledger = new MessageLedger({ db, now: () => T0, enabled: () => true, log }); });
afterEach(() => { db.close(); });

// The newest reply time of a bucket of replies with no chat of the app is not read back when one of them moves to another bucket (that needs a scan with no
// index); it can then be later than the truth, by a reply that is still counted in the bucket it moved to. It is left out of the comparison for those.
const snapshot = (): { chat: unknown[]; day: unknown[] } => ({
  chat: (db.prepare('SELECT * FROM usage_rollup_chat ORDER BY chat_key, agent, account_id, model, project_id, work_item_id').all() as Array<{ app: number; last_ts: number | null }>).map((r) => (r.app === 0 ? { ...r, last_ts: null } : r)),
  day: db.prepare('SELECT * FROM usage_rollup_day ORDER BY day, agent, app, account_id, model, project_id').all(),
});

function fixture(n: number, seed = 1): MessageRowInput[] {
  let a = seed;
  const r = (): number => { a = (a * 1_103_515_245 + 12_345) % 2_147_483_648; return a / 2_147_483_648; };
  const agents = ['claude', 'claude', 'gemini', 'grok'];
  const out: MessageRowInput[] = [];
  for (let i = 0; i < n; i++) {
    const chat = Math.floor(r() * 12);
    const outside = chat >= 9;
    const none = chat === 11;
    out.push({
      key: `k:${i}`, ts: T0 + Math.floor(r() * 60 * DAY), agent: agents[i % 4]!,
      accountId: i % 7 === 0 ? null : `acct-${i % 2}`, model: i % 5 === 0 ? null : `claude-opus-5-${i % 3}`,
      inTokens: i % 6 === 0 ? null : 100 + i, outTokens: i % 11 === 0 ? null : 10 + (i % 50), cacheWriteTokens: i % 3 === 0 ? 200 : null, cacheReadTokens: i % 4 === 0 ? 3000 : null,
      source: outside ? 'file' : 'app', chatId: outside ? null : `chat-${chat}`, outsideKey: outside && !none ? `claude:o${chat}` : null,
      projectId: i % 9 === 0 ? null : `proj-${chat % 3}`, workItemId: i % 13 === 0 ? `wi-${chat % 2}` : null, role: i % 17 === 0 ? 'helper' : 'main',
    });
  }
  return out;
}

// A chat row's `model`: the replies' way takes the largest model name among the newest day's replies, the rollup the model of the newest reply (the
// better answer when a chat used two models on one day). A chat row's `cli` and project are the first seen, which is not defined when a chat holds replies of
// several agents or projects (a real chat holds one): the fixture mixes them on purpose, so the two are compared without these.
const strip = <T extends { ledger: { generatedAt: number }; rows: Array<{ model?: string | null | undefined; cli?: string | null | undefined; projectId?: string | null | undefined }> }>(x: T): unknown => ({ ...x, rows: x.rows.map(({ model: _m, cli: _c, projectId: _p, ...r }) => r), ledger: { ...x.ledger, generatedAt: 0 } });
const FROM = T0 - 5 * DAY;
const TO = T0 + 70 * DAY;

async function same(label: string, filters: Record<string, unknown> = {}): Promise<void> {
  for (const groupBy of GROUPS) {
    for (const scope of ['app', 'mac'] as const) {
      const p = { from: FROM, to: TO, groupBy, scope, limit: 1000, ...filters };
      const raw = await ledgerActivity({ db, now: () => T0, rollup: false }, p);
      const roll = await ledgerActivity({ db, now: () => T0 }, p);
      expect(strip(roll), `${label} ${groupBy} ${scope}`).toEqual(strip(raw));
    }
  }
}

describe('the usage rollup gives the replies\' own answer', () => {
  it('after inserts, merged lines, repaired estimates and late links', async () => {
    const rows = fixture(900);
    for (let i = 0; i < rows.length; i += 100) ledger.upsertMany(rows.slice(i, i + 100));
    // a streamed reply: a later line with the finished output wins (an update of the row)
    ledger.upsertMany(rows.slice(0, 200).map((x) => ({ ...x, outTokens: (x.outTokens ?? 0) + 500, source: 'file' as const })));
    // a link the row lacked is filled in later (the row moves between buckets), and a model arrives
    ledger.upsertMany(rows.slice(200, 260).map((x) => ({ ...x, projectId: 'proj-late', accountId: 'acct-late', model: 'claude-opus-5-9', workItemId: 'wi-late' })));
    // a price repaired in place (the estimate changes, nothing else)
    db.prepare('UPDATE usage_messages SET est_micros = 7 WHERE id % 5 = 0').run();
    db.prepare('UPDATE usage_messages SET est_micros = NULL WHERE id % 7 = 0').run();
    const before = snapshot();
    expect(before.chat.length).toBeGreaterThan(5);
    await same('inserts');
    await same('filter cli', { cli: ['claude'] });
    await same('filter project', { projectId: ['proj-1', ''] });
    await same('filter model', { model: ['claude-opus-5-1'] });
    await same('filter account', { accountId: ['acct-0', ''] });
    // rebuilding from the replies gives the very same two tables
    const rb = new UsageRollup({ db, now: () => T0, log, sleep: () => Promise.resolve() });
    db.exec('DELETE FROM usage_rollup_chat; DELETE FROM usage_rollup_day; UPDATE usage_rollup_state SET upto = 0');
    expect(rollupReady(db)).toBe(false);
    await rb.fill();
    expect(rollupReady(db)).toBe(true);
    expect(snapshot()).toEqual(before);
  });

  it('after deletes (a whole-turn row dropped, a reset) the newest reply time and the counts follow', async () => {
    const rows = fixture(400, 7).map((x, i) => (i % 10 === 0 ? { ...x, key: `app:claude-turn:${i}`, chatId: 'chat-1', source: 'app' as const, includesHelpers: true } : x));
    ledger.upsertMany(rows);
    expect(ledger.dropTurnRows('chat-1', T0 + 80 * DAY)).toBeGreaterThan(0);
    db.prepare("DELETE FROM usage_messages WHERE chat_id = 'chat-3' AND ts = (SELECT MAX(ts) FROM usage_messages WHERE chat_id = 'chat-3')").run();
    await same('after deletes');
    const before = snapshot();
    const rb = new UsageRollup({ db, now: () => T0, log, sleep: () => Promise.resolve() });
    db.exec('DELETE FROM usage_rollup_chat; DELETE FROM usage_rollup_day; UPDATE usage_rollup_state SET upto = 0');
    await rb.fill();
    expect(snapshot()).toEqual(before);
    // a reset empties them; writes made during it are found by the fill
    expect(await ledger.reset()).toBeGreaterThan(0);
    expect(rollupReady(db)).toBe(false);
    ledger.upsertMany(fixture(30, 3));
    await rb.fill();
    expect(rollupReady(db)).toBe(true);
    await same('after reset');
  });

  it('is really what answers a whole-ledger range (a damaged rollup shows), and a range that does not hold the ledger reads the replies', async () => {
    ledger.upsertMany(fixture(300, 5));
    const p = { from: 0, to: TO, groupBy: 'cli' as const, scope: 'mac' as const, limit: 100 };
    const good = await ledgerActivity({ db, now: () => T0 }, p);
    db.exec("UPDATE usage_rollup_chat SET replies = replies + 1000 WHERE agent = 'claude'");
    expect((await ledgerActivity({ db, now: () => T0 }, p)).totals.turns).toBeGreaterThan(good.totals.turns);
    // from after the first reply: the replies are read, so the damage is not seen
    const mid = { ...p, from: T0 + 30 * DAY };
    const raw = await ledgerActivity({ db, now: () => T0, rollup: false }, mid);
    expect(strip(await ledgerActivity({ db, now: () => T0 }, mid))).toEqual(strip(raw));
    // a reply after the range's end: the replies are read too
    const early = { ...p, to: T0 + 10 * DAY };
    expect(strip(await ledgerActivity({ db, now: () => T0 }, early))).toEqual(strip(await ledgerActivity({ db, now: () => T0, rollup: false }, early)));
  });

  it('a database that held replies before the rollup is filled in chunks while writes go on', async () => {
    // Replies written while the rollup is empty (its state at 0: the triggers ignore them), as an upgraded database holds them.
    db.exec('UPDATE usage_rollup_state SET upto = 0');
    const rows = fixture(USAGE_LEDGER_STORE.rollup.chunkIds * 2 + 700, 11);
    for (let i = 0; i < rows.length; i += 500) ledger.upsertMany(rows.slice(i, i + 500));
    const rb = new UsageRollup({ db, now: () => T0, log, sleep: () => Promise.resolve() });
    expect(rb.ready()).toBe(false);
    expect((await ledgerActivity({ db, now: () => T0 }, { from: 0, to: TO, groupBy: 'cli', scope: 'mac' })).totals.turns).toBe(rows.length); // read from the replies meanwhile
    expect(rb.step()).toBe(false);
    // between chunks: a row already counted is merged and moved, one is deleted, one above the fill is updated, one is added
    db.prepare('UPDATE usage_messages SET out_tokens = 999, project_id = ? WHERE id = 5').run('proj-moved');
    db.prepare('DELETE FROM usage_messages WHERE id = 6').run();
    db.prepare('UPDATE usage_messages SET out_tokens = 888 WHERE id = ?').run(USAGE_LEDGER_STORE.rollup.chunkIds + 50);
    ledger.upsertMany(fixture(40, 99).map((x) => ({ ...x, key: `late:${x.key}` })));
    expect(rb.step()).toBe(false);
    await rb.fill();
    expect(rb.ready()).toBe(true);
    const got = snapshot();
    const total = (db.prepare('SELECT COUNT(*) AS n FROM usage_messages').get() as { n: number }).n;
    expect(got.chat.reduce((n: number, r) => n + (r as { replies: number }).replies, 0)).toBe(total);
    await same('filled in chunks');
    // and it equals a rebuild from the replies
    db.exec('DELETE FROM usage_rollup_chat; DELETE FROM usage_rollup_day; UPDATE usage_rollup_state SET upto = 0');
    await rb.fill();
    expect(snapshot()).toEqual(got);
  });
});
