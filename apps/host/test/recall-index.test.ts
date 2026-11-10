import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RECALL, scrubSecrets } from '@idx/protocol/config-recall';
import { readLinesFrom } from '../src/recall/lines.js';
import { RecallIndex } from '../src/recall/recall-index.js';
import { recallHomes } from '../src/recall/sources.js';
import { appendClaudeTurn, buildCorpus, claudeChat, FAKE_KEY, QUERIES } from './fixtures/recall-corpus.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recall-'))); dirs.push(d); return d; };

async function setup(): Promise<{ home: string; idx: RecallIndex; files: ReturnType<typeof buildCorpus> }> {
  const root = scratch();
  const home = join(root, 'home');
  const files = buildCorpus(home);
  const idx = new RecallIndex(join(root, 'recall.db'));
  await idx.pass(recallHomes(home, {}));
  return { home, idx, files };
}

/** Every file under a folder with its bytes' hash and mtime (to prove nothing was written). */
function snapshot(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string): void => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p);
      else out.set(p, `${createHash('sha1').update(readFileSync(p)).digest('hex')}:${statSync(p).mtimeMs}`);
    }
  };
  walk(dir);
  return out;
}

describe('IDX-920 past-chats index', () => {
  it('reads every CLI store, only what people said (no tool output, thinking, reminders or synthetic nudges)', async () => {
    const { idx } = await setup();
    const clis = idx.db.prepare('SELECT cli, COUNT(*) AS n FROM chats WHERE n > 0 GROUP BY cli ORDER BY cli').all();
    expect(clis).toEqual([
      { cli: 'antigravity', n: 1 }, { cli: 'claude', n: 10 }, { cli: 'codex', n: 3 }, { cli: 'cursor', n: 2 }, { cli: 'gemini', n: 3 }, { cli: 'grok', n: 7 },
    ]);
    for (const noise of ['tooloutputword', 'zebra', 'metaword', 'envword', 'syntheticword', 'systemword']) {
      expect(idx.search({ query: noise }), noise).toEqual([]);
    }
  });

  it('answers the 20 fixed loose questions (regression set)', async () => {
    const { idx } = await setup();
    const misses: string[] = [];
    for (const { q, want, within } of QUERIES) {
      const hits = idx.search({ query: q });
      const rank = hits.findIndex((h) => h.nativeId.startsWith(want)) + 1;
      if (rank === 0 || rank > within) misses.push(`${q} → ${hits.map((h) => h.nativeId).join(', ') || 'nothing'}`);
    }
    expect(misses).toEqual([]);
  });

  it('folds repeat chats into one row and ranks agent work below your own chat', async () => {
    const { idx } = await setup();
    const gpu = idx.search({ query: 'character swap gpu status' });
    expect(gpu[0]!.nativeId).toMatch(/^k-gpu-/);
    expect(gpu[0]!.repeats).toHaveLength(4);
    expect(gpu.filter((h) => h.nativeId.startsWith('k-gpu-'))).toHaveLength(1);
    const pkill = idx.search({ query: 'pkill' });
    expect(pkill[0]!.nativeId).toBe('c-pkill');
    expect(pkill[0]!.agent).toBe(false);
    expect(pkill.slice(1).every((h) => h.agent)).toBe(true);
    expect(idx.search({ query: 'pkill', ownOnly: true }).map((h) => h.nativeId)).toEqual(['c-pkill']);
  });

  it('filters by tool, folder and date', async () => {
    const { idx } = await setup();
    expect(idx.search({ query: 'gpu', cli: 'grok' }).every((h) => h.cli === 'grok')).toBe(true);
    expect(idx.search({ query: 'rounding', cli: 'claude' })).toEqual([]);
    expect(idx.search({ query: 'pkill', folder: 'IDX' }).length).toBeGreaterThan(0);
    expect(idx.search({ query: 'pkill', folder: 'fitness' })).toEqual([]);
    expect(idx.search({ query: 'image editing' }).map((h) => h.nativeId)).toContain('x-image');
    expect(idx.search({ query: 'image editing', since: Date.parse('2026-08-01') }).map((h) => h.nativeId)).not.toContain('x-image');
  });

  it('removes secrets before indexing: the key never reaches the index file, and snippets say so', async () => {
    const { idx } = await setup();
    const hit = idx.search({ query: 'deploy script key' })[0]!;
    expect(hit.snippet).toContain(RECALL.redacted);
    expect(hit.snippet).not.toContain(FAKE_KEY);
    idx.db.pragma('wal_checkpoint(TRUNCATE)');
    expect(readFileSync(idx.file).includes(Buffer.from(FAKE_KEY))).toBe(false);
    expect(readFileSync(idx.file).includes(Buffer.from('hunter2hunter2'))).toBe(false);
    expect(JSON.stringify(idx.read({ id: hit.id, seq: hit.seq }))).not.toContain(FAKE_KEY);
    expect(scrubSecrets(`token = ${'a'.repeat(30)}`)).toBe(`token = ${RECALL.redacted}`);
  });

  it('never writes, moves or deletes a chat file', async () => {
    const root = scratch();
    const home = join(root, 'home');
    buildCorpus(home);
    const before = snapshot(home);
    const idx = new RecallIndex(join(root, 'recall.db'));
    await idx.pass(recallHomes(home, {}));
    idx.search({ query: 'pkill' });
    idx.read({ id: idx.search({ query: 'pkill' })[0]!.id });
    await idx.pass(recallHomes(home, {}));
    expect(snapshot(home)).toEqual(before);
  });

  it('reads only the new part of a grown file, and starts over when a file is replaced', async () => {
    const { home, idx, files } = await setup();
    const n0 = (idx.db.prepare('SELECT COUNT(*) AS n FROM msg').get() as { n: number }).n;
    appendClaudeTurn(files.pkillChat, 'c-pkill', '/work/idx', 'Also add a check that fails CI on pkill', 'Added a CI grep for pkill.');
    const r = await idx.pass(recallHomes(home, {}));
    expect(r.read).toBe(1);
    expect(r.bytes).toBeLessThan(1000);
    expect((idx.db.prepare('SELECT COUNT(*) AS n FROM msg').get() as { n: number }).n).toBe(n0 + 2);
    expect(idx.search({ query: 'CI grep' })[0]?.nativeId).toBe('c-pkill');
    // Nothing changed: nothing is read.
    expect((await idx.pass(recallHomes(home, {}))).read).toBe(0);
    // Replaced (rewritten shorter): read again from the start, the old text leaves.
    const f = claudeChat(home, { id: 'c-pkill', cwd: '/work/idx', day: 1, turns: [['Totally different words: marmalade', 'ok']] });
    expect(f).toBe(files.pkillChat);
    await idx.pass(recallHomes(home, {}));
    expect(idx.search({ query: 'CI grep', ownOnly: true })).toEqual([]);
    expect(idx.search({ query: 'marmalade' })[0]?.nativeId).toBe('c-pkill');
  });

  it('follows a Gemini rewind: rewound words leave the index', async () => {
    const { home, idx, files } = await setup();
    expect(idx.search({ query: 'haiku' })[0]?.nativeId).toBe('g-monsoon');
    appendFileSync(files.geminiRewind, `${JSON.stringify({ $rewindTo: 'g-monsoon-u0' })}\n${JSON.stringify({ id: 'n1', type: 'user', content: [{ text: 'Write a limerick about the monsoon rain' }], timestamp: '2026-09-09T00:00:00Z' })}\n`);
    await idx.pass(recallHomes(home, {}));
    expect(idx.search({ query: 'limerick monsoon' })[0]?.nativeId).toBe('g-monsoon');
  });

  it('a chat whose file is gone leaves the index', async () => {
    const { home, idx, files } = await setup();
    rmSync(files.pkillChat);
    await idx.pass(recallHomes(home, {}));
    expect(idx.search({ query: 'loose pkill exact PID', ownOnly: true })).toEqual([]);
  });

  it('read: messages around the hit, capped, the hit always included', async () => {
    const { idx } = await setup();
    const hit = idx.search({ query: 'rotis raita' })[0]!;
    const r = idx.read({ id: hit.id, seq: hit.seq })!;
    expect(r.messages.some((m) => m.seq === hit.seq)).toBe(true);
    expect(r.messages[0]!.role).toBe('user');
    const tiny = idx.read({ id: hit.id, seq: hit.seq, maxChars: 30 })!;
    expect(tiny.cut).toBe(true);
    expect(tiny.messages.reduce((n, m) => n + m.text.length, 0)).toBeLessThanOrEqual(31);
    expect(idx.read({ id: '999999' })).toBeUndefined();
  });

  it('a version change drops the old cache and rebuilds', async () => {
    const root = scratch();
    const file = join(root, 'recall.db');
    const a = new RecallIndex(file);
    a.db.pragma('user_version = 999');
    a.close();
    const b = new RecallIndex(file);
    expect(b.db.pragma('user_version', { simple: true })).toBe(RECALL.schemaVersion);
    b.close();
  });
});

describe('IDX-920 line reader (fixed memory ceiling)', () => {
  it('skips an over-long line without keeping it, leaves a half-written last line for later', async () => {
    const root = scratch();
    const f = join(root, 'x.jsonl');
    writeFileSync(f, `a\n${'x'.repeat(5000)}\nb\npartial`);
    const lines: string[] = [];
    const r = await readLinesFrom(f, 0, (l) => { lines.push(l); }, { chunkBytes: 64, maxLineBytes: 1000 });
    expect(lines).toEqual(['a', 'b']);
    expect(r.skipped).toBe(1);
    expect(r.offset).toBe(statSync(f).size - 'partial'.length);
    appendFileSync(f, ' line\n');
    const more: string[] = [];
    const r2 = await readLinesFrom(f, r.offset, (l) => { more.push(l); }, { chunkBytes: 64 });
    expect(more).toEqual(['partial line']);
    expect(r2.offset).toBe(statSync(f).size);
  });
});

describe('IDX-1165 past chats list (recall.recent)', () => {
  it('lists every chat newest first, paged by before + beforeId with no repeat and none skipped, and never writes to the CLI stores', async () => {
    const { home, idx } = await setup();
    const touched = snapshot(home);
    const all = idx.recent({ limit: RECALL.recent.maxLimit });
    expect(all.length).toBe((idx.db.prepare('SELECT COUNT(*) AS n FROM chats WHERE n > 0').get() as { n: number }).n);
    expect(all.map((h) => h.updatedAt)).toEqual([...all.map((h) => h.updatedAt)].sort((a, b) => b - a));
    const paged: string[] = [];
    let last: { updatedAt: number; id: string } | undefined;
    for (let i = 0; i < all.length; i++) {
      const page = idx.recent({ limit: 4, ...(last ? { before: last.updatedAt, beforeId: last.id } : {}) });
      if (page.length === 0) break;
      paged.push(...page.map((h) => h.id));
      last = page.at(-1);
    }
    expect(paged).toEqual(all.map((h) => h.id));
    expect(new Set(paged).size).toBe(paged.length);
    expect(snapshot(home)).toEqual(touched);
  });

  it('a time alone never repeats a chat (rows older than it only)', async () => {
    const { idx } = await setup();
    const first = idx.recent({ limit: 5 });
    const next = idx.recent({ limit: 5, before: first.at(-1)!.updatedAt });
    expect(next.every((h) => h.updatedAt < first.at(-1)!.updatedAt)).toBe(true);
    expect(next.some((h) => first.some((f) => f.id === h.id))).toBe(false);
  });

  it('filters by tool, folder and own chats; a row carries no search marks', async () => {
    const { idx } = await setup();
    const codex = idx.recent({ cli: 'codex', limit: RECALL.recent.maxLimit });
    expect(codex.length).toBe(3);
    expect(codex.every((h) => h.cli === 'codex' && h.matches.length === 0 && h.hits === 0)).toBe(true);
    const own = idx.recent({ ownOnly: true, limit: RECALL.recent.maxLimit });
    expect(own.every((h) => !h.agent)).toBe(true);
    expect(own.length).toBeLessThan(idx.recent({ limit: RECALL.recent.maxLimit }).length);
    const folder = codex[0]!.folder;
    if (folder) expect(idx.recent({ folder: folder.slice(1, -1).toUpperCase(), limit: RECALL.recent.maxLimit }).some((h) => h.id === codex[0]!.id)).toBe(true);
  });
});
