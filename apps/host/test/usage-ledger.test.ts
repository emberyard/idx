import { createRpcClient } from '@idx/protocol/rpc';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../src/start-host.js';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Part } from '@idx/protocol/schemas';
import { openDatabase } from '../src/db/database.js';
import { UsageLedger, type LedgerSession } from '../src/usage/usage-ledger.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

type UsagePart = Extract<Part, { type: 'usage' }>;
const T0 = new Date(2026, 9, 24, 10).getTime();
const session: LedgerSession = { id: 's1', kind: 'claude', projectId: 'p1', profileId: 'acct', title: 'Fix IDX-496 ledger' };
const usage = (over: Partial<UsagePart> = {}): UsagePart => ({ type: 'usage', inputTokens: 1000, outputTokens: 50, durationMs: 700, costUsd: 0.02, totalCostUsd: 0.02, totalTokens: 1050, ...over });

function make(opts: { enabled?: boolean; kind?: 'claude-bedrock' | 'antigravity-google' | undefined; throwAccount?: boolean } = {}) {
  const db = openDatabase(':memory:');
  let on = opts.enabled !== false;
  const dir = mkdtempSync(join(tmpdir(), 'idx-usage-'));
  const logs: string[] = [];
  const ledger = new UsageLedger({
    db, now: () => T0, log: (m) => { logs.push(m); },
    settings: { get: () => ({ usageTracking: on }) },
    account: (id) => { if (opts.throwAccount) throw new Error('gone'); return id === 'acct' ? { kind: opts.kind ?? 'claude-bedrock', metered: true } : undefined; },
    exportDir: () => dir,
  });
  return { db, ledger, dir, logs, setEnabled: (v: boolean) => { on = v; } };
}

describe('reply time (ticket 1547)', () => {
  it('a reply time longer than any real reply (a Unix time from a missing start) is stored as not measured, never as a figure', () => {
    const m = make();
    m.ledger.recordTurn(session, 'bad', usage({ durationMs: 1_796_025_027_898 }), T0);
    m.ledger.recordTurn(session, 'ok', usage({ durationMs: 90_000 }), T0);
    const rows = m.db.prepare(`SELECT id, duration_ms AS d FROM usage_events WHERE kind = 'turn' ORDER BY id`).all() as { id: string; d: number | null }[];
    expect(rows).toEqual([{ id: 'turn:bad', d: null }, { id: 'turn:ok', d: 90_000 }]);
  });
});

describe('UsageLedger.costBar (IDX-626)', () => {
  it('sums CLI-reported cost for one chat and the local day, and leaves a missing figure null', () => {
    const m = make();
    m.ledger.recordTurn(session, 'a', usage({ costUsd: 1.25, inputTokens: 100, outputTokens: 20 }), T0);
    m.ledger.recordTurn(session, 'b', usage({ costUsd: 0, inputTokens: 10, outputTokens: 1 }), T0);
    m.ledger.recordTurn({ ...session, id: 's2' }, 'c', usage({ costUsd: 0.5 }), T0);
    m.ledger.recordTurn({ ...session, id: 's3' }, 'd', usage({ costUsd: 9 }), T0 - 86_400_000);
    m.db.prepare(`INSERT INTO usage_events (id, kind, ts, day, origin, cost_usd, cost_source, session_id) VALUES ('est', 'turn', ?, '2026-10-24', 'chat', 99, 'estimated', 's1')`).run(T0);
    const bar = m.ledger.costBar('s1');
    expect(bar.chatUsd).toBeCloseTo(1.25);
    expect(bar.dayUsd).toBeCloseTo(1.75);
    expect(bar.chatTurns).toBe(3);
    expect(bar.chatUnpriced).toBe(2);
    expect(bar.chatTokens).toBe(131);
    expect(bar.dayUsd).not.toBe(99);
    expect(m.ledger.costBar('missing')).toEqual({ chatUsd: null, dayUsd: bar.dayUsd, chatTurns: 0, dayTurns: bar.dayTurns, chatUnpriced: 0, dayUnpriced: bar.dayUnpriced, chatTokens: null, dayTokens: bar.dayTokens });
  });
  it('a plan account still shows the CLI figure as stored, and never invents one', () => {
    const m = make();
    m.ledger.recordTurn({ ...session, profileId: 'plan' }, 'p', usage({ costUsd: 0.4 }), T0);
    expect(m.ledger.costBar('s1').chatUsd).toBeCloseTo(0.4);
    const empty = make();
    expect(empty.ledger.costBar('s1').chatUsd).toBeNull();
  });
});

describe('UsageLedger.spend (IDX-747 P5)', () => {
  it('sums reported cost of metered turns for today, this month and one chat; unreported cost and other months add nothing', () => {
    const m = make();
    m.ledger.recordTurn(session, 'a', usage({ costUsd: 2 }), T0);
    m.ledger.recordTurn(session, 'b', usage({ costUsd: 3 }), T0 - 86_400_000);
    m.ledger.recordTurn({ ...session, id: 's2' }, 'c', usage({ costUsd: 4 }), T0);
    m.ledger.recordTurn(session, 'd', usage({ costUsd: 0 }), T0); // no cost reported: NULL, not counted
    m.ledger.recordTurn(session, 'e', usage({ costUsd: 100 }), new Date(2026, 8, 20, 10).getTime()); // last month
    expect(m.ledger.spend()).toEqual({ dayUsd: 6, monthUsd: 9, chatUsd: null });
    expect(m.ledger.spend('s1').chatUsd).toBe(105);
  });
  it('a plan account never counts', () => {
    const m = make();
    m.ledger.recordTurn({ ...session, profileId: 'plan' }, 'p', usage({ costUsd: 50 }), T0);
    expect(m.ledger.spend()).toEqual({ dayUsd: 0, monthUsd: 0, chatUsd: null });
  });
});

describe('UsageLedger (IDX-496)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('records one row per turn with the split cache, pool, ticket key and cost source; the same turn twice is one row', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.recordTurn(session, 'msg1', usage({ model: 'opus', requestedModel: 'default', cacheReadTokens: 700, cacheWriteTokens: 100, reasoningTokens: 9, calls: 4, fastMode: true, effort: 'high' }), T0);
    m.ledger.recordTurn(session, 'msg1', usage({ inputTokens: 99999 }), T0); // re-delivered: ignored
    const rows = m.db.prepare('SELECT * FROM usage_events').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'turn:msg1', kind: 'turn', feature_id: null, ts: T0, day: '2026-10-24', cli: 'claude', origin: 'chat', model: 'opus', requested_model: 'default',
      account_id: 'acct', pool: 'claude-bedrock', metered: 1, in_total: 1000, cache_read: 700, cache_write: 100, out: 50, reasoning: 9, calls: 4,
      cost_usd: 0.02, cost_source: 'cli', fast: 1, effort: 'high', duration_ms: 700, session_id: 's1', project_id: 'p1', ticket_key: 'IDX-496',
    });
  });

  it('never invents values: an unreported cost, cache and reasoning stay NULL, and an unknown account leaves the pool NULL', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.recordTurn({ ...session, profileId: 'unknown', title: 'no key here' }, 'm', usage({ costUsd: 0 }), T0);
    expect(m.db.prepare('SELECT cost_usd, cost_source, cache_read, cache_write, reasoning, pool, metered, fast, ticket_key FROM usage_events').get())
      .toEqual({ cost_usd: null, cost_source: 'none', cache_read: null, cache_write: null, reasoning: null, pool: null, metered: null, fast: null, ticket_key: null });
    const t = make({ throwAccount: true }); dirs.push(t.dir);
    t.ledger.recordTurn(session, 'm', usage(), T0); // a failing account lookup must not lose the turn
    expect(t.db.prepare('SELECT pool FROM usage_events').get()).toEqual({ pool: null });
  });

  it('names an Antigravity account turn "agy" (its chats are stored as gemini)', () => {
    const m = make({ kind: 'antigravity-google' }); dirs.push(m.dir);
    m.ledger.recordTurn({ ...session, kind: 'gemini' }, 'm', usage(), T0);
    expect(m.db.prepare('SELECT cli, pool FROM usage_events').get()).toEqual({ cli: 'agy', pool: 'antigravity-google' });
  });

  it('records feature events (open, switch, terminal, search) without a migration and refuses ids that could hold content', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.recordEvent('open', 'chat.new', { sessionId: 's1', projectId: 'p1', cli: 'grok' });
    m.ledger.recordEvent('switch', 'project.switch');
    m.ledger.recordEvent('terminal', 'terminal.run');
    m.ledger.recordEvent('search', 'palette.search');
    m.ledger.recordEvent('search', 'Some user query text'); // not a dotted id
    m.ledger.recordEvent('open', '/Users/me/secret');
    expect(m.db.prepare("SELECT kind, feature_id, cli, session_id, cost_source FROM usage_events ORDER BY kind, feature_id").all()).toEqual([
      { kind: 'open', feature_id: 'chat.new', cli: 'grok', session_id: 's1', cost_source: 'none' },
      { kind: 'search', feature_id: 'palette.search', cli: null, session_id: null, cost_source: 'none' },
      { kind: 'switch', feature_id: 'project.switch', cli: null, session_id: null, cost_source: 'none' },
      { kind: 'terminal', feature_id: 'terminal.run', cli: null, session_id: null, cost_source: 'none' },
    ]);
    expect(m.ledger.daily()).toEqual([]); // events are not turns
  });

  it('the switch stops new rows; saved rows stay until Reset; Reset empties and recording continues', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.recordTurn(session, 'a', usage(), T0);
    m.setEnabled(false);
    m.ledger.recordTurn(session, 'b', usage(), T0);
    m.ledger.recordEvent('open', 'chat.new');
    expect(m.ledger.status()).toEqual({ enabled: false, rows: 1, since: '2026-10-24' });
    expect(m.ledger.reset()).toBe(1);
    expect(m.ledger.status()).toEqual({ enabled: false, rows: 0, since: null });
    m.setEnabled(true);
    m.ledger.recordTurn(session, 'c', usage(), T0);
    expect(m.ledger.status().rows).toBe(1);
  });

  it('daily rolls up per day x CLI x pool x model and keeps cli-reported and unpriced turns apart', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.recordTurn(session, 'a', usage({ model: 'opus', cacheReadTokens: 100 }), T0);
    m.ledger.recordTurn(session, 'b', usage({ model: 'opus', cacheReadTokens: 50, costUsd: 0.03 }), T0);
    m.ledger.recordTurn(session, 'c', usage({ model: 'opus', costUsd: 0 }), T0);
    expect(m.ledger.daily(7)).toEqual([{
      day: '2026-10-24', cli: 'claude', pool: 'claude-bedrock', accountId: 'acct', model: 'opus', fast: null, turns: 3,
      inTotal: 3000, cacheRead: 150, cacheWrite: null, out: 150, reasoning: null, costCliUsd: 0.05, costEstimatedUsd: null, unpricedTurns: 1,
    }]);
  });

  it('exports every row as JSON (0600) and a write failure is logged, never thrown', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.recordTurn(session, 'a', usage(), T0);
    m.ledger.recordEvent('open', 'chat.new');
    const out = m.ledger.export();
    expect(out.rows).toBe(2);
    expect(existsSync(out.path)).toBe(true);
    expect(statSync(out.path).mode & 0o777).toBe(0o600);
    const j = JSON.parse(readFileSync(out.path, 'utf8')) as { schema: number; rows: Array<{ id: string }> };
    expect(j.schema).toBe(1);
    expect(j.rows).toHaveLength(2);
    m.db.exec('DROP VIEW usage_daily; DROP TABLE usage_events');
    m.ledger.recordTurn(session, 'z', usage(), T0);
    expect(m.logs).toContain('usage ledger write failed');
  });
});

describe('usage ledger through the session service', () => {
  let env: SessionEnv;
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

  it('stores a completed turn once (re-delivery ignored), counts only, and records the chat start as an open event', async () => {
    const db = openDatabase(':memory:');
    const ledger = new UsageLedger({ db, now: () => T0, log: () => undefined, settings: { get: () => ({}) }, exportDir: () => tmpdir() });
    env = makeSessionEnv({ usage: ledger });
    // The ledger is a separate db from the session env's; read it through `ledger`.
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'sonnet' });
    await env.sessions.send(s.id, { text: 'PRIVATE PROMPT TEXT' });
    const d: FakeDriver = env.lastDriver();
    const answer = { id: 'a1', sessionId: s.id, role: 'assistant' as const, ts: T0, parts: [
      { type: 'text' as const, text: 'SECRET ANSWER' },
      { type: 'usage' as const, inputTokens: 100, outputTokens: 20, cacheReadTokens: 60, durationMs: 5, costUsd: 0.01, totalCostUsd: 0.01, totalTokens: 120 },
    ] };
    d.events.emit('message', answer);
    d.events.emit('message', answer);
    const rows = db.prepare('SELECT * FROM usage_events ORDER BY kind').all() as Array<Record<string, unknown>>;
    expect(rows.map((r) => [r['kind'], r['feature_id']])).toEqual([['open', 'chat.new'], ['turn', null]]);
    expect(rows[1]).toMatchObject({ id: 'turn:a1', cli: 'claude', model: 'sonnet', in_total: 100, out: 20, cache_read: 60, session_id: s.id });
    expect(JSON.stringify(rows)).not.toMatch(/PRIVATE|SECRET/);
  });
});

describe('usage.* RPC and the settings switch', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); rmSync(dir, { recursive: true, force: true }); });

  it('status, event, switch off via settings, export, reset', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-usage-rpc-'));
    host = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, drivers: { claude: (id) => new FakeDriver(id) }, usageExportDir: () => join(dir, 'dl') });
    const client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    expect(await client.call('usage.status', {})).toEqual({ enabled: true, rows: 0, since: null });
    await client.call('usage.event', { kind: 'search', featureId: 'palette.search' });
    await expect(client.call('usage.event', { kind: 'search', featureId: 'free text query' })).rejects.toThrow();
    await expect(client.call('usage.event', { kind: 'turn' as never, featureId: 'x.y' })).rejects.toThrow();
    expect((await client.call('usage.status', {})).rows).toBe(1);
    await client.call('settings.set', { usageTracking: false } as never);
    await client.call('usage.event', { kind: 'search', featureId: 'palette.search' });
    expect(await client.call('usage.status', {})).toMatchObject({ enabled: false, rows: 1 });
    const out = await client.call('usage.export', {});
    expect(out.rows).toBe(1);
    expect(existsSync(out.path)).toBe(true);
    expect(await client.call('usage.reset', {})).toEqual({ deleted: 1 });
    expect(await client.call('usage.daily', {})).toEqual([]);
    client.close();
  });
});
