import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimateMicros, USAGE_PRICES } from '@idx/protocol/config-usage-ledger';
import type { ApiUsage } from '@idx/protocol/driver';
import { openDatabase, type Db } from '../src/db/database.js';
import type { ChatFile } from '../src/recall/sources.js';
import { claudeUsageLine } from '../src/usage/claude-file-lines.js';
import { FileArchive } from '../src/usage/file-archive.js';
import { FileScan } from '../src/usage/file-scan.js';
import { LiveRecorder } from '../src/usage/live-record.js';
import { LastingUsage } from '../src/usage/lasting-usage.js';
import { MessageLedger } from '../src/usage/message-ledger.js';
import { UsageResets } from '../src/usage/usage-resets.js';

// IDX-1595: the lasting per-reply usage record. Hand-written fixtures only: no real chat file or database is ever read here.
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
let dir = '';
let db: Db;
let on = true;
const log = (): void => undefined;
const sleep = (): Promise<void> => new Promise((r) => { setImmediate(r); });

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'idx-usage-')); db = openDatabase(':memory:'); on = true; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); db.close(); });

const ledger = (): MessageLedger => new MessageLedger({ db, now: () => T0, enabled: () => on, log });

interface L { id: string; out?: number | null; model?: string; at?: number; sidechain?: boolean; agentId?: string; inTok?: number; w1h?: number }
function line(o: L): string {
  const usage: Record<string, unknown> = { input_tokens: o.inTok ?? 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 100 - (o.w1h ?? 0), ephemeral_1h_input_tokens: o.w1h ?? 0 } };
  if (o.out !== null) usage['output_tokens'] = o.out ?? 10;
  return JSON.stringify({ type: 'assistant', sessionId: 's1', cwd: '/work/proj', timestamp: new Date(o.at ?? T0).toISOString(), ...(o.sidechain ? { isSidechain: true } : {}), ...(o.agentId ? { agentId: o.agentId } : {}), message: { id: o.id, role: 'assistant', model: o.model ?? 'claude-opus-5-5', content: [{ type: 'text', text: 'hello' }], usage } });
}
function chatFile(path: string, opts: { agent?: boolean; nativeId?: string } = {}): ChatFile {
  const st = statSync(path);
  return { cli: 'claude', path, format: 'claude', whole: false, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, nativeId: opts.nativeId ?? 's1', folder: '', agent: opts.agent ?? false };
}
const scan = (files: () => ChatFile[], extra: Partial<ConstructorParameters<typeof FileScan>[0]> = {}): FileScan =>
  new FileScan({ db, ledger: ledger(), now: () => T0, log, homes: () => { throw new Error('no real home'); }, list: () => Promise.resolve(files()), sleep, busy: () => false, ...extra });
const rows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM usage_messages ORDER BY dedupe_key').all() as Array<Record<string, unknown>>;

describe('dedupe', () => {
  it('a reply streamed on several lines counts once, with the finished output', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, [line({ id: 'msg_a', out: 1 }), line({ id: 'msg_a', out: 1 }), line({ id: 'msg_a', out: 120 }), line({ id: 'msg_b', out: 40 })].join('\n') + '\n');
    await scan(() => [chatFile(f)]).passNow();
    const r = rows();
    expect(r).toHaveLength(2);
    expect(r.find((x) => x['dedupe_key'] === 'claude:msg_a')!['out_tokens']).toBe(120);
  });

  it('a larger early line never beaten by a later placeholder (order does not matter)', () => {
    const l = ledger();
    l.upsert({ key: 'claude:m', ts: T0, agent: 'claude', source: 'file', outTokens: 200, inTokens: 3 });
    l.upsert({ key: 'claude:m', ts: T0, agent: 'claude', source: 'file', outTokens: 1, inTokens: 9 });
    expect(rows()[0]!['out_tokens']).toBe(200);
    expect(rows()[0]!['in_tokens']).toBe(3);
  });

  it('a resumed or copied chat file does not count its replies again', async () => {
    const a = join(dir, 'a.jsonl');
    const b = join(dir, 'b.jsonl');
    const body = [line({ id: 'msg_1', out: 30 }), line({ id: 'msg_2', out: 31 })].join('\n') + '\n';
    writeFileSync(a, body);
    writeFileSync(b, body + line({ id: 'msg_3', out: 32 }) + '\n'); // a resumed session replays history, then adds
    const s = scan(() => [chatFile(a, { nativeId: 'a' }), chatFile(b, { nativeId: 'b' })]);
    await s.passNow();
    expect(rows().map((r) => r['dedupe_key'])).toEqual(['claude:msg_1', 'claude:msg_2', 'claude:msg_3']);
    // a backup copy of a file, read from another path, adds nothing
    const c = join(dir, 'copy.jsonl');
    writeFileSync(c, body);
    await scan(() => [chatFile(a, { nativeId: 'a' }), chatFile(b, { nativeId: 'b' }), chatFile(c, { nativeId: 'c' })]).passNow();
    expect(rows()).toHaveLength(3);
  });

  it('a live row and a file row of the same reply count once', async () => {
    const l = ledger();
    const live = new LiveRecorder({ ledger: l, db, now: () => T0, account: () => ({ kind: 'claude-subscription' }) });
    live.api({ id: 'chat1', kind: 'claude', projectId: 'p1', profileId: 'acct1' }, { messageId: 'msg_live', model: 'claude-opus-5-5', inputTokens: 5, outputTokens: 50, cacheReadTokens: 1000, cacheWriteTokens: 100 });
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, line({ id: 'msg_live', out: 50 }) + '\n' + line({ id: 'msg_other', out: 7 }) + '\n');
    await new FileScan({ db, ledger: l, now: () => T0, log, homes: () => { throw new Error('x'); }, list: () => Promise.resolve([chatFile(f)]), sleep, busy: () => false }).passNow();
    const r = rows();
    expect(r).toHaveLength(2);
    const both = r.find((x) => x['dedupe_key'] === 'claude:msg_live')!;
    expect(both['source']).toBe('app');
    expect(both['chat_id']).toBe('chat1');
    expect(both['plan']).toBe('Claude subscription');
  });
});

describe('helpers', () => {
  it('a reply in a helper file or marked sidechain is a helper reply with its id', async () => {
    const main = join(dir, 's1.jsonl');
    const sub = join(dir, 'agent-abc123.jsonl');
    writeFileSync(main, line({ id: 'msg_main', out: 10 }) + '\n' + line({ id: 'msg_side', out: 11, sidechain: true, agentId: 'abc999' }) + '\n');
    writeFileSync(sub, line({ id: 'msg_help', out: 12 }) + '\n');
    await scan(() => [chatFile(main), chatFile(sub, { agent: true, nativeId: 's1/agent-abc123' })]).passNow();
    const by = Object.fromEntries(rows().map((r) => [r['dedupe_key'], r]));
    expect(by['claude:msg_main']!['role']).toBe('main');
    expect(by['claude:msg_side']!['role']).toBe('helper');
    expect(by['claude:msg_side']!['helper_id']).toBe('abc999');
    expect(by['claude:msg_help']!['role']).toBe('helper');
    expect(by['claude:msg_help']!['helper_id']).toBe('agent-abc123');
  });

  it('a live helper reply carries the tool call that started it; a turn with per-reply rows adds no whole-turn row', () => {
    const l = ledger();
    const live = new LiveRecorder({ ledger: l, db, now: () => T0 });
    const s = { id: 'chat1', kind: 'claude', projectId: 'p1', profileId: 'acct1' };
    live.api(s, { messageId: 'msg_m', outputTokens: 10 });
    live.api(s, { messageId: 'msg_h', outputTokens: 20, helperId: 'toolu_9' });
    live.turn(s, 'chatmsg1', { type: 'usage', inputTokens: 1100, outputTokens: 30, durationMs: 1, costUsd: null, totalCostUsd: null, totalTokens: 1130 }, T0);
    const r = rows();
    expect(r.map((x) => x['dedupe_key'])).toEqual(['claude:msg_h', 'claude:msg_m']);
    expect(r[0]!['helper_id']).toBe('toolu_9');
  });

  it('with no per-reply report a Claude turn is ONE row flagged "includes helpers", dropped once the file holds the chat\'s replies', () => {
    const l = ledger();
    const live = new LiveRecorder({ ledger: l, db, now: () => T0 });
    live.turn({ id: 'chat1', kind: 'claude', projectId: 'p1', profileId: 'a' }, 'cm1', { type: 'usage', inputTokens: 1100, outputTokens: 30, durationMs: 1, costUsd: null, totalCostUsd: null, totalTokens: 1130, cacheReadTokens: 1000, model: 'claude-opus-5-5' }, T0);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!['includes_helpers']).toBe(1);
    expect(rows()[0]!['in_tokens']).toBe(100); // the prompt, cache parts taken out
    expect(l.dropTurnRows('chat1', T0 + 1000)).toBe(1);
    expect(rows()).toHaveLength(0);
  });

  it('an agent that reports only whole turns gets one row per turn, once', () => {
    const l = ledger();
    const live = new LiveRecorder({ ledger: l, db, now: () => T0 });
    const s = { id: 'g1', kind: 'grok', projectId: 'p1', profileId: 'a' };
    const part = { type: 'usage' as const, inputTokens: 500, outputTokens: 9, durationMs: 1, costUsd: null, totalCostUsd: null, totalTokens: 509 };
    live.turn(s, 'm1', part, T0);
    live.turn(s, 'm1', part, T0);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!['agent']).toBe('grok');
    expect(rows()[0]!['includes_helpers']).toBe(0);
  });
});

describe('null versus 0', () => {
  it('a figure the line does not carry is null, a reported 0 is 0, and totals say which replies reported nothing', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, [line({ id: 'm_none', out: null }), line({ id: 'm_zero', out: 0 }), line({ id: 'm_ten', out: 10 })].join('\n') + '\n');
    await scan(() => [chatFile(f)]).passNow();
    const by = Object.fromEntries(rows().map((r) => [r['dedupe_key'], r]));
    expect(by['claude:m_none']!['out_tokens']).toBeNull();
    expect(by['claude:m_zero']!['out_tokens']).toBe(0);
    const t = await ledger().totals({ from: 0, to: T0 + 1, groupBy: 'agent' });
    expect(t.all.replies).toBe(3);
    expect(t.all.outputTokens).toBe(10);
  });

  it('a synthetic error reply and a line with no id record nothing', () => {
    expect(claudeUsageLine(line({ id: 'x', model: '<synthetic>' }), false, null)).toBeUndefined();
    expect(claudeUsageLine(JSON.stringify({ type: 'assistant', timestamp: new Date(T0).toISOString(), message: { usage: { output_tokens: 3 } } }), false, null)).toBeUndefined();
    expect(claudeUsageLine(JSON.stringify({ type: 'user', message: { content: 'usage assistant' } }), false, null)).toBeUndefined();
  });

  it('nothing reported at all is not priced as zero', () => {
    const p = estimateMicros({ model: 'claude-opus-5-5', day: '2026-11-20', in: null, out: null, cacheWrite: null, cacheWrite1h: null, cacheRead: null });
    expect(p.micros).toBeNull();
    expect(p.flag).toBe('not_reported');
  });
});

describe('price', () => {
  it('prices from the dated table: input, output, 5-minute cache write and cache read at the model\'s own rates', () => {
    // Opus 5.5: $4 in, $20 out, $5 cache write, $0.20 cache read per million.
    const p = estimateMicros({ model: 'claude-opus-5-5', day: '2026-11-20', in: 1_000_000, out: 1_000_000, cacheWrite: 1_000_000, cacheWrite1h: 0, cacheRead: 1_000_000 });
    expect(p.micros).toBe(Math.round((4 + 20 + 5 + 0.2) * 1e6));
    expect(p.version).toBe(USAGE_PRICES.version);
    expect(p.flag).toBeNull();
  });

  it('Opus 5 and Opus 5.5 are different rows (cache read $0.50 versus $0.20)', () => {
    const a = estimateMicros({ model: 'claude-opus-5', day: '2026-11-20', in: 0, out: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 1_000_000 });
    const b = estimateMicros({ model: 'claude-opus-5-5', day: '2026-11-20', in: 0, out: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 1_000_000 });
    expect(a.micros).toBe(500_000);
    expect(b.micros).toBe(200_000);
  });

  it('an unknown family or no model gets no estimate; a model of a known family is priced like its newest one and says so (ticket 1985)', () => {
    const base = { day: '2026-11-20', in: 10, out: 10, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0 };
    expect(estimateMicros({ ...base, model: 'claude-future-9' })).toMatchObject({ micros: null, flag: 'unknown_model' });
    expect(estimateMicros({ ...base, model: null })).toMatchObject({ micros: null, flag: 'unknown_model' });
    expect(estimateMicros({ ...base, model: 'claude-3-opus-20240229' })).toMatchObject({ micros: 240, flag: 'family_estimate' });
    expect(estimateMicros({ ...base, model: 'claude-opus-9' })).toMatchObject({ micros: 240, flag: 'family_estimate' });
  });

  it('a reply older than every dated row of its model gets no estimate', () => {
    expect(estimateMicros({ model: 'claude-opus-5-5', day: '2024-01-01', in: 10, out: 10, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0 })).toMatchObject({ micros: null, flag: 'before_price_date' });
  });

  it('1-hour cache written is priced at its own rate, with no floor flag (ticket 1985)', () => {
    const p = estimateMicros({ model: 'claude-sonnet-5-5', day: '2026-11-20', in: 0, out: 0, cacheWrite: 1_000_000, cacheWrite1h: 400_000, cacheRead: 0 });
    expect(p.micros).toBe(3_100_000); // 600k at 2.5 + 400k at 4
    expect(p.flag).toBeNull();
  });

  it('the stored estimate follows the merged tokens, and totals sum it with unpriced and floor counts', async () => {
    const l = ledger();
    l.upsert({ key: 'claude:a', ts: T0, agent: 'claude', source: 'file', model: 'claude-opus-5-5', inTokens: 1_000_000, outTokens: 100, cacheReadTokens: 0 });
    l.upsert({ key: 'claude:b', ts: T0, agent: 'claude', source: 'file', model: 'claude-mystery', inTokens: 5, outTokens: 5 });
    const t = await l.totals({ from: 0, to: T0 + 1, groupBy: 'model' });
    const opus = t.groups.find((g) => g.key === 'claude-opus-5-5')!;
    expect(opus.estimateUsd).toBeCloseTo(4.002, 6);
    const mystery = t.groups.find((g) => g.key === 'claude-mystery')!;
    expect(mystery.estimateUsd).toBeNull();
    expect(mystery.unpriced).toBe(1);
    expect(t.all.unpriced).toBe(1);
  });
});

describe('totals', () => {
  it('groups by agent, account, project, day and month, and filters by role', async () => {
    const l = ledger();
    const day = (d: number): number => Date.UTC(2026, 10, d, 10);
    l.upsert({ key: 'k1', ts: day(2), agent: 'claude', accountId: 'a1', projectId: 'p1', source: 'file', inTokens: 1, outTokens: 2, model: 'claude-opus-5-5' });
    l.upsert({ key: 'k2', ts: day(2), agent: 'claude', accountId: 'a2', projectId: 'p2', source: 'file', inTokens: 1, outTokens: 3, role: 'helper', model: 'claude-opus-5-5' });
    l.upsert({ key: 'k3', ts: Date.UTC(2026, 11, 1, 10), agent: 'grok', source: 'app', inTokens: 4, outTokens: 5 });
    const q = { from: 0, to: Date.UTC(2027, 0, 1) };
    expect((await l.totals({ ...q, groupBy: 'agent' })).groups.map((g) => [g.key, g.replies])).toEqual([['claude', 2], ['grok', 1]]);
    expect((await l.totals({ ...q, groupBy: 'account' })).groups.map((g) => g.key).sort()).toEqual(['a1', 'a2', null]);
    expect((await l.totals({ ...q, groupBy: 'month' })).groups.map((g) => g.key)).toEqual(['2026-11', '2026-12']);
    expect((await l.totals({ ...q, groupBy: 'agent', role: 'helper' })).all.outputTokens).toBe(3);
    expect((await l.totals({ ...q, groupBy: 'project', projectId: 'p1' })).all.replies).toBe(1);
  });

  it('groups by work item through the chat link', async () => {
    db.prepare("INSERT INTO work_item_chats (work_item_id, session_id, role, added_at) VALUES ('w1', 'chatX', 'owner', 1)").run();
    const l = ledger();
    l.upsert({ key: 'k1', ts: T0, agent: 'claude', chatId: 'chatX', source: 'app', outTokens: 2 });
    l.upsert({ key: 'k2', ts: T0, agent: 'claude', chatId: 'chatY', source: 'app', outTokens: 3 });
    const t = await l.totals({ from: 0, to: T0 + 1, groupBy: 'work' });
    expect(t.groups.map((g) => [g.key, g.replies]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([[null, 1], ['w1', 1]]);
  });
});

describe('Off writes nothing', () => {
  it('the ledger, the file reader and the live recorder all write nothing when usage tracking is off', async () => {
    on = false;
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, line({ id: 'm1' }) + '\n');
    const l = ledger();
    l.upsert({ key: 'k', ts: T0, agent: 'claude', source: 'app' });
    new LiveRecorder({ ledger: l, db, now: () => T0 }).api({ id: 'c', kind: 'claude', projectId: 'p', profileId: 'a' }, { messageId: 'm2' } as ApiUsage);
    const r = await scan(() => [chatFile(f)]).passNow();
    expect(r.rows).toBe(0);
    expect(rows()).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_file_cursor').get()).toEqual({ n: 0 });
  });
});

describe('file reader', () => {
  it('reads only the new bytes of a grown file, and marks the backfill done after a full pass', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, line({ id: 'm1', out: 5 }) + '\n');
    const s = scan(() => [chatFile(f)]);
    const first = await s.passNow();
    expect(first).toMatchObject({ files: 1, rows: 1, backfillDone: true });
    expect((await s.passNow()).files).toBe(0); // unchanged
    appendFileSync(f, line({ id: 'm2', out: 6 }) + '\n');
    const again = await s.passNow();
    expect(again).toMatchObject({ files: 1, rows: 1 });
    expect(rows()).toHaveLength(2);
  });

  it('an unfinished last line waits for the next pass', async () => {
    const f = join(dir, 's1.jsonl');
    const whole = line({ id: 'm2', out: 6 });
    writeFileSync(f, line({ id: 'm1', out: 5 }) + '\n' + whole.slice(0, 40));
    const s = scan(() => [chatFile(f)]);
    await s.passNow();
    expect(rows()).toHaveLength(1);
    appendFileSync(f, `${whole.slice(40)}\n`);
    await s.passNow();
    expect(rows()).toHaveLength(2);
  });

  it('a switched-off agent\'s files are never listed', async () => {
    let listedWith: ReadonlySet<string> | undefined;
    const s = new FileScan({ db, ledger: ledger(), now: () => T0, log, homes: () => { throw new Error('x'); }, skip: () => new Set(['claude']), list: (skip) => { listedWith = skip; return Promise.resolve([]); }, sleep, busy: () => false });
    await s.passNow();
    expect(listedWith).toBeUndefined(); // an agent that is off is not even asked for
  });

  it('a line over the size limit is skipped and counted, never kept', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, line({ id: 'm1', out: 5 }) + '\n' + 'x'.repeat(5 << 20) + '\n' + line({ id: 'm2', out: 6 }) + '\n');
    const s = scan(() => [chatFile(f)]);
    const r = await s.passNow();
    expect(r.linesTooLong).toBe(1);
    expect(rows()).toHaveLength(2);
    expect(s.linesTooLong()).toBe(1);
  });
});

describe('archive', () => {
  const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
  const mk = (files: () => ChatFile[], cap = 1e12, enabled = (): boolean => on): FileArchive =>
    new FileArchive({ db, dataDir: join(dir, 'data'), now: () => T0, log, enabled, capBytes: () => cap, homes: () => { throw new Error('x'); }, list: () => Promise.resolve(files()), sleep, busy: () => false });

  it('copies new files, never touches the originals, and keeps a checksum list', async () => {
    const src = join(dir, 'src');
    mkdirSync(src);
    const f = join(src, 's1.jsonl');
    writeFileSync(f, `${line({ id: 'm1' })}\n`);
    utimesSync(f, 1_700_000_000, 1_700_000_000);
    const before = { sha: sha(f), mtime: statSync(f).mtimeMs, size: statSync(f).size };
    const a = mk(() => [chatFile(f)]);
    const r = await a.passNow();
    expect(r.files).toBe(1);
    const held = db.prepare('SELECT * FROM usage_archive').all() as Array<{ rel_name: string; sha256: string; bytes: number }>;
    expect(held).toHaveLength(1);
    expect(held[0]!.sha256).toBe(before.sha);
    expect(sha(join(a.dir, held[0]!.rel_name))).toBe(before.sha);
    expect({ sha: sha(f), mtime: statSync(f).mtimeMs, size: statSync(f).size }).toEqual(before);
    expect((await a.passNow()).files).toBe(0);
  });

  it('a grown file only has its new bytes appended; a rewritten file is kept as a second version', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, `${line({ id: 'm1' })}\n`);
    const a = mk(() => [chatFile(f)]);
    await a.passNow();
    appendFileSync(f, `${line({ id: 'm2' })}\n`);
    const grown = await a.passNow();
    expect(grown.files).toBe(1);
    let held = db.prepare('SELECT * FROM usage_archive ORDER BY version').all() as Array<{ version: number; rel_name: string; sha256: string; bytes: number }>;
    expect(held).toHaveLength(1);
    expect(held[0]!.bytes).toBe(statSync(f).size);
    expect(sha(join(a.dir, held[0]!.rel_name))).toBe(sha(f));
    // an agent rewrites its file (a resume or compact): both versions are kept
    const firstCopy = readFileSync(join(a.dir, held[0]!.rel_name));
    writeFileSync(f, `${line({ id: 'zzz', out: 99 })}\n${line({ id: 'yyy', out: 98 })}\n${line({ id: 'xxx', out: 97 })}\n`);
    await a.passNow();
    held = db.prepare('SELECT * FROM usage_archive ORDER BY version').all() as typeof held;
    expect(held.map((h) => h.version)).toEqual([1, 2]);
    expect(readFileSync(join(a.dir, held[0]!.rel_name))).toEqual(firstCopy); // the first version is untouched
    expect(sha(join(a.dir, held[1]!.rel_name))).toBe(sha(f));
  });

  it('stops at the size limit with one plain line, and never deletes what it holds', async () => {
    const f1 = join(dir, 'a.jsonl');
    const f2 = join(dir, 'b.jsonl');
    writeFileSync(f1, 'a'.repeat(600));
    writeFileSync(f2, 'b'.repeat(600));
    const a = mk(() => [chatFile(f1), chatFile(f2)], 1000);
    const r = await a.passNow();
    expect(r.files).toBe(1);
    expect(r.skippedForCap).toBe(1);
    expect(a.capReached()).toBe(true);
    expect(a.capLine()).toMatch(/limit/);
    expect(a.stats().files).toBe(1);
  });

  it('Off (the switch) copies nothing and deletes nothing', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, 'a'.repeat(50));
    const a = mk(() => [chatFile(f)]);
    await a.passNow();
    on = false;
    appendFileSync(f, 'more');
    const r = await a.passNow();
    expect(r.files).toBe(0);
    expect(a.stats().files).toBe(1);
  });
});

describe('reset and export', () => {
  it('reset clears the per-reply rows in pieces; export writes every row', async () => {
    const l = ledger();
    const batch = Array.from({ length: 12_000 }, (_, i) => ({ key: `k${i}`, ts: T0 + i, agent: 'claude', source: 'file' as const, outTokens: i }));
    for (let i = 0; i < batch.length; i += 2000) l.upsertMany(batch.slice(i, i + 2000));
    let text = '';
    expect(await l.exportRows((c) => { text += c; })).toBe(12_000);
    expect(text.trim().split('\n')).toHaveLength(12_000);
    expect(await l.reset()).toBe(12_000);
    expect(l.count()).toBe(0);
  });
});

describe('the record as the host serves it', () => {
  it('health names rows by source and agent, the last live row, the file reader and the archive; export and reset cover the per-reply rows and leave the archive', async () => {
    const f = join(dir, 's1.jsonl');
    writeFileSync(f, line({ id: 'm1', out: 5 }) + '\n' + line({ id: 'm2', out: 6 }) + '\n');
    const l = ledger();
    const sc = new FileScan({ db, ledger: l, now: () => T0, log, homes: () => { throw new Error('x'); }, list: () => Promise.resolve([chatFile(f)]), sleep, busy: () => false });
    const ar = new FileArchive({ db, dataDir: join(dir, 'data'), now: () => T0, log, enabled: () => on, capBytes: () => 1e9, homes: () => { throw new Error('x'); }, list: () => Promise.resolve([chatFile(f)]), sleep, busy: () => false });
    const rs = new UsageResets({ db, now: () => T0, enabled: () => on, log });
    new LiveRecorder({ ledger: l, db, now: () => T0 }).turn({ id: 'g1', kind: 'grok', projectId: 'p', profileId: 'a' }, 'gm1', { type: 'usage', inputTokens: 10, outputTokens: 2, durationMs: 1, costUsd: null, totalCostUsd: null, totalTokens: 12 }, T0);
    await sc.passNow();
    await ar.passNow();
    const lasting = new LastingUsage({ ledger: l, scan: sc, archive: ar, resets: rs, now: () => T0, archiveOn: () => on, exportDir: () => join(dir, 'exports') });
    const h = await lasting.health();
    expect(h).toMatchObject({ enabled: true, rows: 3, backfillDone: true, filesRead: 1, lastLiveRowAt: T0, lastFileScanAt: T0, archive: { on: true, files: 1, capReached: false, line: null } });
    expect(h.bySource).toEqual(expect.arrayContaining([{ source: 'app', rows: 1 }, { source: 'file', rows: 2 }]));
    expect(h.byAgent.map((a) => a.agent).sort()).toEqual(['claude', 'grok']);
    expect(h.archive.bytes).toBe(statSync(f).size);
    const ex = await lasting.exportMessages();
    expect(ex.rows).toBe(3);
    expect(readFileSync(ex.path, 'utf8').trim().split('\n')).toHaveLength(3);
    expect(readFileSync(ex.path, 'utf8')).not.toMatch(/hello/); // ids and numbers only: no chat text
    expect(await lasting.reset()).toBe(3);
    expect(l.count()).toBe(0);
    expect(ar.stats().files).toBe(1); // Reset never deletes the archive
  });
});

// IDX-1676: the ledger's health totals are extended, not recounted; they must always equal a full count.
describe('health totals (incremental)', () => {
  const full = (): { rows: number; byAgent: Array<{ agent: string; rows: number }> } => {
    const r = db.prepare('SELECT agent, COUNT(*) AS n FROM usage_messages GROUP BY agent').all() as Array<{ agent: string; n: number }>;
    return { rows: r.reduce((n, x) => n + x.n, 0), byAgent: r.map((x) => ({ agent: x.agent, rows: x.n })).sort((a, b) => b.rows - a.rows || a.agent.localeCompare(b.agent)) };
  };
  const seen = async (l: MessageLedger): Promise<{ rows: number; byAgent: Array<{ agent: string; rows: number }> }> => {
    const h = await l.health();
    return { rows: h.rows, byAgent: h.byAgent.map((x) => ({ agent: x.agent, rows: x.rows })).sort((a, b) => b.rows - a.rows || a.agent.localeCompare(b.agent)) };
  };
  it('matches a full count after more rows, after a drop of whole-turn rows and after a reset', async () => {
    const l = ledger();
    for (let i = 0; i < 30; i++) l.upsert({ key: `claude:a${i}`, ts: T0 + i, agent: i % 3 ? 'claude' : 'gemini', source: 'file', outTokens: 5 });
    expect(await seen(l)).toEqual(full());
    for (let i = 0; i < 12; i++) l.upsert({ key: `claude:b${i}`, ts: T0 + 100 + i, agent: 'claude', source: 'app', outTokens: 5 });
    expect(await seen(l)).toEqual(full()); // extended
    l.upsert({ key: 'app:claude-turn:t1', ts: T0 + 5, agent: 'claude', source: 'app', outTokens: 5, chatId: 'c1', includesHelpers: true });
    expect(await seen(l)).toEqual(full());
    expect(l.dropTurnRows('c1', T0 + 10)).toBe(1);
    expect(await seen(l)).toEqual(full()); // a drop starts over
    await l.reset();
    expect(await seen(l)).toEqual({ rows: 0, byAgent: [] });
    l.upsert({ key: 'claude:c0', ts: T0, agent: 'claude', source: 'file', outTokens: 5 });
    expect(await seen(l)).toEqual(full());
  });
});
