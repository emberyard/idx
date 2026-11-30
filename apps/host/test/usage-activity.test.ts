import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { csvCell, emptyActivity, exportActivity, queryActivity } from '../src/usage/usage-activity.js';

const T0 = new Date(2026, 10, 4, 12).getTime();
const H = 3_600_000;
const D = 24 * H;
const day = (ts: number): string => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function seed() {
  const db = openDatabase(':memory:');
  const now = Date.now();
  for (const [id, name] of [['p1', 'idx'], ['p2', 'llm-rating']] as const) {
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, 'repo', 1, 1)`).run(id, name, `/x/${id}`);
  }
  const chat = (id: string, project: string, title: string, status: string, mode: string | null = null) =>
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, permission_mode, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, ?, ?, 1, 1, 1)`).run(id, project, title, status, mode);
  chat('s1', 'p1', 'Build ledger IDX-1', 'done');
  chat('s2', 'p1', '=SUM(A1) chat', 'error', 'bypass');
  chat('s3', 'p2', 'Grok run', 'idle');
  const turn = (id: string, ts: number, over: Record<string, unknown>) => {
    const r = { cli: 'claude', model: 'm-a', session: 's1', project: 'p1', in: 100, out: 10, cost: null as number | null, dur: 1000, metered: 0, origin: 'chat', ticket: null as string | null, ...over };
    db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, metered, in_total, out, cost_usd, cost_source, duration_ms, session_id, project_id, ticket_key)
      VALUES (?, 'turn', ?, ?, ?, ?, ?, 'acct', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, ts, day(ts), r.cli, r.origin, r.model, r.metered, r.in, r.out, r.cost, r.cost === null ? 'none' : 'cli', r.dur, r.session, r.project, r.ticket);
  };
  turn('t1', now - 1 * H, { cost: 1.5, out: 100, ticket: 'IDX-1' });
  turn('t2', now - 2 * H, { out: 50, dur: 6 * 60_000 });
  turn('t3', now - 3 * H, { session: 's2', out: 20, cost: 0.5, metered: 1 });
  turn('t4', now - 4 * H, { cli: 'grok', model: 'g-1', session: 's3', project: 'p2', in: 40, out: null as unknown as number, cost: null });
  turn('t5', now - 5 * H, { cli: 'newcli', model: null, session: 's3', project: 'p2', in: null as unknown as number, out: null as unknown as number });
  turn('old1', now - 10 * D, { out: 7 });
  turn('prev1', now - 8 * D, { out: 9, cost: 2 });
  db.prepare(`INSERT INTO usage_events (id, kind, feature_id, ts, day, origin, cost_source) VALUES ('f1', 'open', 'chat.new', ?, ?, 'chat', 'none')`).run(now, day(now));
  return { db, now };
}
const q = (now: number, over: Record<string, unknown> = {}) => ({ sinceMs: now - 7 * D, groupBy: 'cli' as const, ...over });

describe('queryActivity (IDX-972)', () => {
  it('groups by CLI; totals equal a hand sum; feature events and older turns are not counted', () => {
    const { db, now } = seed();
    const r = queryActivity(db, q(now), now);
    expect(r.rows.map((x) => x.key).sort()).toEqual(['claude', 'grok', 'newcli']);
    const hand = db.prepare(`SELECT COUNT(*) n, SUM(out) o, SUM(in_total) i FROM usage_events WHERE kind='turn' AND ts >= ?`).get(now - 7 * D) as { n: number; o: number; i: number };
    expect(r.totals.turns).toBe(hand.n);
    expect(r.totals.out).toBe(hand.o);
    expect(r.totals.inTotal).toBe(hand.i);
    expect(r.totals.chats).toBe(3);
  });
  it('ticket 1165: groups by account, labelled with the profile label; totals equal the rows; an unknown account is its own empty-key row', () => {
    const { db, now } = seed();
    db.prepare(`UPDATE profiles SET label = 'Personal Max' WHERE id = 'personal'`).run();
    db.prepare(`UPDATE usage_events SET account_id = 'personal' WHERE id IN ('t1', 't2')`).run();
    db.prepare(`UPDATE usage_events SET account_id = NULL WHERE id = 't5'`).run();
    const r = queryActivity(db, q(now, { groupBy: 'account' }), now);
    const personal = r.rows.find((x) => x.key === 'personal')!;
    expect(personal.label).toBe('Personal Max');
    expect(personal.turns).toBe(2);
    expect(r.rows.find((x) => x.key === '')?.label).toBeNull();
    expect(r.rows.reduce((n, x) => n + x.turns, 0)).toBe(r.totals.turns);
    expect(r.rows.reduce((n, x) => n + (x.costCliUsd ?? 0), 0)).toBeCloseTo(r.totals.costCliUsd ?? 0);
  });
  it('a figure nobody reported stays null, never 0', () => {
    const { db, now } = seed();
    const r = queryActivity(db, q(now), now);
    const grok = r.rows.find((x) => x.key === 'grok')!;
    expect(grok.out).toBeNull();
    expect(grok.costCliUsd).toBeNull();
    expect(grok.inTotal).toBe(40);
    const unknown = r.rows.find((x) => x.key === 'newcli')!;
    expect([unknown.inTotal, unknown.out, unknown.costCliUsd]).toEqual([null, null, null]);
    expect(unknown.unpricedTurns).toBe(1);
    const claude = r.rows.find((x) => x.key === 'claude')!;
    expect(claude.costCliUsd).toBeCloseTo(2);
    expect(claude.unpricedTurns).toBe(1);
  });
  it('days are the local day stored at insert and are grouped through the day index, with no per-row date maths', () => {
    const { db } = seed();
    const local = new Date(2026, 10, 20, 1, 30).getTime();
    db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, in_total, out, cost_usd, cost_source, duration_ms, session_id, project_id)
      VALUES ('late', 'turn', ?, ?, 'claude', 'chat', 'm-a', 'acct', 1, 1, 0.42, 'cli', 1000, 's1', 'p1')`).run(local, day(local));
    const r = queryActivity(db, { sinceMs: local - 2 * D, untilMs: local + D, groupBy: 'day' }, local + 1000);
    expect(r.days.map((d) => d.day)).toContain(day(local));
    expect(r.rows.map((row) => row.key)).toContain(day(local));
    const src = readFileSync(new URL('../src/usage/usage-activity.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/strftime\([^)]*localtime/);
    const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT e.day, COUNT(*) FROM usage_events e WHERE e.kind = 'turn' GROUP BY e.day`).all() as Array<{ detail: string }>).map((p) => p.detail).join(' ');
    expect(plan).toContain('usage_events_day');
  });
  it('previous period: same filters over the equal span before; null when empty', () => {
    const { db, now } = seed();
    const r = queryActivity(db, q(now), now);
    expect(r.previous?.turns).toBe(2);
    expect(r.previous?.out).toBe(16);
    expect(r.previous?.costCliUsd).toBeCloseTo(2);
    expect(queryActivity(db, q(now, { sinceMs: now - 60 * D, untilMs: now - 40 * D }), now).previous).toBeNull();
  });
  it.each([
    ['cli', { cli: ['grok'] }, 1],
    ['unknown cli by empty id', { cli: [''] }, 0],
    ['project', { projectId: ['p2'] }, 2],
    ['model', { model: ['m-a'] }, 3],
    ['status error', { status: ['error'] }, 1],
    ['bypass chats', { bypassOnly: true }, 1],
    ['long turns', { minDurationMs: 5 * 60_000 }, 1],
    ['ticket', { ticket: 'IDX-1' }, 1],
    ['billing metered', { billing: 'metered' }, 1],
    ['billing plan', { billing: 'plan' }, 4],
    ['chat spend over 1', { minCostUsd: 1 }, 2],
    ['chat spend over 0.4', { minCostUsd: 0.4 }, 3],
    ['one chat', { sessionId: 's2' }, 1],
  ] as const)('filter %s keeps the right turns', (_n, f, turns) => {
    const { db, now } = seed();
    expect(queryActivity(db, q(now, f), now).totals.turns).toBe(turns);
  });
  it('an unknown-model filter finds the row with no model', () => {
    const { db, now } = seed();
    expect(queryActivity(db, q(now, { model: [''] }), now).totals.turns).toBe(1);
    expect(queryActivity(db, q(now, { cli: ['newcli'] }), now).totals.turns).toBe(1);
  });
  it('filters combine and never leak a value into the SQL', () => {
    const { db, now } = seed();
    expect(queryActivity(db, q(now, { cli: ['claude'], status: ['done'], projectId: ['p1'] }), now).totals.turns).toBe(2);
    expect(queryActivity(db, q(now, { cli: ["x' OR '1'='1"] }), now).totals.turns).toBe(0);
  });
  it('chat rows carry title, project, CLI and state; day rows sort newest first; the row limit does not change totals', () => {
    const { db, now } = seed();
    const chats = queryActivity(db, q(now, { groupBy: 'chat', limit: 1 }), now);
    expect(chats.rows).toHaveLength(1);
    expect(chats.rowCount).toBe(3);
    expect(chats.totals.turns).toBe(5);
    const all = queryActivity(db, q(now, { groupBy: 'chat' }), now);
    const s2 = all.rows.find((r) => r.key === 's2')!;
    expect([s2.label, s2.projectName, s2.cli, s2.status]).toEqual(['=SUM(A1) chat', 'idx', 'claude', 'error']);
    expect(all.totals.errorChats).toBe(1);
    const days = queryActivity(db, q(now, { groupBy: 'day', sinceMs: now - 30 * D }), now);
    expect(days.rows.map((r) => r.key)).toEqual([...days.rows.map((r) => r.key)].sort().reverse());
  });
  it('filter menus list every CLI, project and model the ledger holds (a new CLI appears by itself), whatever the filters', () => {
    const { db, now } = seed();
    const r = queryActivity(db, q(now, { cli: ['grok'] }), now);
    expect(r.options.cli).toEqual(['', 'claude', 'grok', 'newcli'].filter((c) => c !== '').sort());
    expect(r.options.project.map((p) => p.name)).toEqual(['idx', 'llm-rating']);
    expect(r.options.model).toContain('g-1');
    expect(r.coverage).toEqual({ rows: 7, since: day(now - 10 * D), imported: 0 });
    expect(r.days.every((d) => typeof d.day === 'string')).toBe(true);
  });
  it('imported rows are counted in the coverage; a deleted chat and project still count, with no label', () => {
    const { db, now } = seed();
    db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, out, cost_source, session_id, project_id) VALUES ('imp', 'turn', ?, ?, 'claude', 'import', 5, 'none', 'gone', 'gone-p')`).run(now - H, day(now));
    const r = queryActivity(db, q(now, { groupBy: 'chat' }), now);
    expect(r.coverage.imported).toBe(1);
    const gone = r.rows.find((x) => x.key === 'gone')!;
    expect([gone.label, gone.projectName, gone.status]).toEqual([null, null, null]);
  });
  it('an empty ledger answers with zero rows and null totals', () => {
    const db = openDatabase(':memory:');
    const r = queryActivity(db, { sinceMs: 0, groupBy: 'project' }, Date.now());
    expect(r.rows).toEqual([]);
    expect(r.totals).toEqual(emptyActivity().totals);
    expect(r.previous).toBeNull();
  });
});

describe('exportActivity (IDX-972)', () => {
  it('writes the filter and scope first, every row, and defuses a formula in a chat title', () => {
    const { db, now } = seed();
    const dir = mkdtempSync(join(tmpdir(), 'idx-act-'));
    const out = exportActivity(db, q(now, { groupBy: 'chat' }), 'csv', 'Last 7 days\nCLI: Claude', dir, now);
    expect(out.rows).toBe(3);
    const lines = readFileSync(out.path, 'utf8').split('\n');
    expect(lines[0]).toBe('# Filter: Last 7 days CLI: Claude');
    expect(lines[1]).toBe('# Covers: App chats only');
    expect(lines[2]).toMatch(/^label,key,project,cli,model,state_now,turns/);
    expect(readFileSync(out.path, 'utf8')).toContain(`'=SUM(A1) chat`);
    const json = exportActivity(db, q(now), 'json', 'x', dir, now);
    const parsed = JSON.parse(readFileSync(json.path, 'utf8')) as { covers: string; rows: unknown[]; totals: { turns: number } };
    expect(parsed.covers).toBe('App chats only');
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.totals.turns).toBe(5);
  });
  it('csvCell quotes commas, quotes and newlines and leaves null empty', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(0)).toBe('0');
    expect(csvCell('-1 day')).toBe("'-1 day");
  });
});

describe('reply time sum (ticket 1547)', () => {
  it('leaves an impossible stored reply time out of the sum, and reads Not reported (null) when nothing real is left', () => {
    const { db, now } = seed();
    db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, in_total, out, cost_source, duration_ms, session_id, project_id)
      VALUES ('bad1', 'turn', ?, ?, 'solo', 'chat', 'm', 'acct', 1, 1, 'none', 1796025027898, 's1', 'p1')`).run(now - 1000, day(now));
    const r = queryActivity(db, q(now), now);
    const solo = r.rows.find((x) => x.key === 'solo');
    expect(solo?.turns).toBe(1);
    expect(solo?.durationMs).toBeNull();
    expect(r.totals.durationMs).toBeLessThan(7 * D);
  });
});
