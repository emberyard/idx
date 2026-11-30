import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RECALL } from '@idx/protocol/config-recall';
import { RecallIndex } from '../src/recall/recall-index.js';
import { recallHomes, type RecallFs } from '../src/recall/sources.js';

const dirs: string[] = [];
const limits = RECALL.limits as { maxFilesPerPass: number; hotFiles: number };
const saved = { cap: limits.maxFilesPerPass, hot: limits.hotFiles };
afterEach(() => { limits.maxFilesPerPass = saved.cap; limits.hotFiles = saved.hot; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recall-cap-'))); dirs.push(d); return d; };

const line = (role: 'user' | 'assistant', text: string, cwd: string, id: string): string =>
  `${JSON.stringify({ type: role, sessionId: id, cwd, isSidechain: false, timestamp: '2026-01-01T00:00:00Z', message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } })}\n`;

/** One Claude chat file (or a sub-agent file) with a unique word, its mtime set `age` seconds before a fixed base. */
function put(home: string, folder: string, id: string, word: string, age: number, agent = false): string {
  const dir = join(home, '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'));
  const file = agent ? join(dir, 'sess-parent', 'subagents', `agent-${id}.jsonl`) : join(dir, `${id}.jsonl`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, line('user', `${word} question`, folder, id) + line('assistant', `${word} answer`, folder, id));
  const t = 1_800_000_000 - age;
  utimesSync(file, t, t);
  return file;
}

const hits = (idx: RecallIndex, word: string): number => idx.search({ query: word }).length;

describe('IDX-1555 the file cap limits reading, not what is remembered', () => {
  it('an older file that still exists keeps its row across passes; a deleted file loses its row', async () => {
    const root = scratch();
    const home = join(root, 'home');
    const files = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'].map((w, i) => put(home, '/work/one', `id-${w}`, `${w}word`, i * 100));
    const idx = new RecallIndex(join(root, 'recall.db'));
    const h = recallHomes(home, {});
    await idx.pass(h);
    expect(hits(idx, 'foxtrotword')).toBe(1);
    limits.maxFilesPerPass = 3;
    await idx.pass(h);
    await idx.pass(h);
    for (const w of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']) expect(hits(idx, `${w}word`), w).toBe(1);
    expect((idx.db.prepare('SELECT COUNT(*) AS n FROM files').get() as { n: number }).n).toBe(6);
    unlinkSync(files[5]!);
    await idx.pass(h);
    expect(hits(idx, 'foxtrotword')).toBe(0);
    expect(hits(idx, 'echoword')).toBe(1);
    expect((idx.db.prepare('SELECT COUNT(*) AS n FROM files').get() as { n: number }).n).toBe(5);
    idx.close();
  });

  it('under the cap the files not read yet are read by the next pass', async () => {
    const root = scratch();
    const home = join(root, 'home');
    ['one', 'two', 'three', 'four'].forEach((w, i) => put(home, '/work/two', `id-${w}`, `${w}token`, i * 100));
    limits.maxFilesPerPass = 2;
    const idx = new RecallIndex(join(root, 'recall.db'));
    const h = recallHomes(home, {});
    await idx.pass(h);
    expect(hits(idx, 'onetoken') + hits(idx, 'twotoken')).toBe(2);
    expect(hits(idx, 'threetoken') + hits(idx, 'fourtoken')).toBe(0);
    await idx.pass(h);
    expect(hits(idx, 'threetoken') + hits(idx, 'fourtoken')).toBe(2);
    idx.close();
  });

  it('sub-agent files do not evict chat files under the cap', async () => {
    const root = scratch();
    const home = join(root, 'home');
    put(home, '/work/three', 'chat-a', 'realchatone', 500);
    put(home, '/work/three', 'chat-b', 'realchattwo', 600);
    ['x', 'y', 'z'].forEach((s, i) => put(home, '/work/three', `sub-${s}`, `agentwork${s}`, i, true));
    limits.maxFilesPerPass = 2;
    const idx = new RecallIndex(join(root, 'recall.db'));
    await idx.pass(recallHomes(home, {}));
    expect(hits(idx, 'realchatone')).toBe(1);
    expect(hits(idx, 'realchattwo')).toBe(1);
    expect((idx.db.prepare('SELECT COUNT(*) AS n FROM chats WHERE agent = 1 AND n > 0').get() as { n: number }).n).toBe(0);
    idx.close();
  });
});

describe('IDX-1555 a poke runs a hot pass, not the full listing', () => {
  function counting(): { fs: RecallFs; calls: { readdir: number; stat: number } } {
    const calls = { readdir: 0, stat: 0 };
    const fs: RecallFs = {
      readdir: async (d) => { calls.readdir++; return readdirSync(d); },
      stat: async (f) => { calls.stat++; return statSync(f); },
    };
    return { fs, calls };
  }

  it('re-stats at most hotFiles known files, lists no store, and still reads a grown file and a new file of the written folder', async () => {
    const root = scratch();
    const home = join(root, 'home');
    const total = 250;
    const paths = Array.from({ length: total }, (_, i) => put(home, `/work/proj${i % 25}`, `id-${i}`, `seed${i}zz`, i * 10));
    const { fs, calls } = counting();
    const h = { ...recallHomes(home, {}), fs };
    const idx = new RecallIndex(join(root, 'recall.db'));
    await idx.pass(h);
    const full = { ...calls };
    expect(full.stat).toBeGreaterThanOrEqual(total);
    expect(full.readdir).toBeGreaterThan(25);

    calls.readdir = 0; calls.stat = 0;
    appendFileSync(paths[3]!, line('user', 'grownwordqq follow up', '/work/proj3', 'id-3'));
    await idx.hot(h, []);
    expect(calls.readdir).toBe(0);
    expect(calls.stat).toBeLessThanOrEqual(RECALL.limits.hotFiles);
    expect(hits(idx, 'grownwordqq')).toBe(1);

    // A brand-new chat in the folder just written to is found by listing that one folder only.
    put(home, '/work/proj7', 'id-new', 'freshwordqq', 0);
    calls.readdir = 0; calls.stat = 0;
    await idx.hot(h, ['/work/proj7']);
    expect(calls.readdir).toBeLessThanOrEqual(2 + 1);
    expect(calls.stat).toBeLessThanOrEqual(RECALL.limits.hotFiles + 20);
    expect(hits(idx, 'freshwordqq')).toBe(1);
    // eslint-disable-next-line no-console
    console.log(`fs calls: full pass readdir=${full.readdir} stat=${full.stat}; poke readdir<=${calls.readdir} stat<=${calls.stat}`);
    idx.close();
  });

  it('a hot pass never removes a row', async () => {
    const root = scratch();
    const home = join(root, 'home');
    const file = put(home, '/work/gone', 'id-gone', 'vanishword', 0);
    const idx = new RecallIndex(join(root, 'recall.db'));
    const h = recallHomes(home, {});
    await idx.pass(h);
    unlinkSync(file);
    await idx.hot(h, []);
    expect(hits(idx, 'vanishword')).toBe(1);
    await idx.pass(h);
    expect(hits(idx, 'vanishword')).toBe(0);
    idx.close();
  });
});
