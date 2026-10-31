import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { literalIgnore, ShadowStore } from '../src/snapshots/shadow-store.js';

/** Every entry under `dir` (recursive, relative), sorted: proves nothing new appeared in the user's folder. */
function listing(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    out.push(rel);
    if (e.isDirectory() && !e.isSymbolicLink()) out.push(...listing(join(dir, e.name), rel));
  }
  return out.sort();
}

describe('ShadowStore (IDX-625)', { timeout: 30_000 }, () => {
  let base: string;
  let work: string;
  let store: ShadowStore;
  const logs: string[] = [];
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'idx-shadow-'));
    work = join(base, 'folder');
    mkdirSync(work);
    store = new ShadowStore({ root: join(base, 'data', 'snapshots'), log: (m) => logs.push(m), now: Date.now, maxFileBytes: 1024 });
  });
  afterEach(async () => {
    await store.settled();
    rmSync(base, { recursive: true, force: true });
  });

  it('snapshots, restores and undoes a restore, writing nothing into the folder', async () => {
    writeFileSync(join(work, 'a.txt'), 'one\n');
    mkdirSync(join(work, 'sub'));
    writeFileSync(join(work, 'sub', 'b.txt'), 'bee\n');
    const before = listing(work);
    const s1 = await store.snapshot('p1', work, { reason: 'turn-start' });
    expect(listing(work)).toEqual(before);
    // the "turn": edit, create, delete
    writeFileSync(join(work, 'a.txt'), 'two\n');
    writeFileSync(join(work, 'new.txt'), 'fresh\n');
    rmSync(join(work, 'sub', 'b.txt'));
    const s2 = await store.snapshot('p1', work, { reason: 'turn-end' });
    expect(s2.tree).not.toBe(s1.tree);
    const changes = await store.changes('p1', s1.id, s2.id);
    expect(changes.map((c) => `${c.change}:${c.path}`).sort()).toEqual(['added:new.txt', 'deleted:sub/b.txt', 'modified:a.txt']);
    // restore to s1 (pre = s2)
    const r = await store.restore('p1', work, s1.id, s2.id);
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('one\n');
    expect(readFileSync(join(work, 'sub', 'b.txt'), 'utf8')).toBe('bee\n');
    expect(existsSync(join(work, 'new.txt'))).toBe(false);
    expect(r.deleted).toEqual(['new.txt']);
    expect(r.written.sort()).toEqual(['a.txt', 'sub/b.txt']);
    // undo = restore to s2
    const s3 = await store.snapshot('p1', work, { reason: 'before-restore' });
    expect(s3.tree).toBe(s1.tree);
    expect(s3.id).toBe(s1.id); // an identical tree shares its commit
    await store.restore('p1', work, s2.id, s3.id);
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('two\n');
    expect(readFileSync(join(work, 'new.txt'), 'utf8')).toBe('fresh\n');
    expect(existsSync(join(work, 'sub', 'b.txt'))).toBe(false);
    expect(store.entries('p1').map((e) => e.reason)).toEqual(['turn-start', 'turn-end', 'before-restore']);
  });

  it('leaves out files over the size cap and never overwrites them on restore', async () => {
    writeFileSync(join(work, 'small.txt'), 'x\n');
    writeFileSync(join(work, 'big.bin'), Buffer.alloc(4096, 1));
    const s1 = await store.snapshot('p1', work, { reason: 'turn-start' });
    expect(s1.skippedBig).toBe(1);
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', s1.tree], { env: { ...process.env, GIT_DIR: store.gitDir('p1') } }).toString();
    expect(files.trim().split('\n')).toEqual(['small.txt']);
    // a tracked file that grows past the cap leaves the store
    writeFileSync(join(work, 'small.txt'), Buffer.alloc(2048, 2));
    const s2 = await store.snapshot('p1', work, { reason: 'turn-end' });
    const files2 = execFileSync('git', ['ls-tree', '-r', '--name-only', s2.tree], { env: { ...process.env, GIT_DIR: store.gitDir('p1') } }).toString();
    expect(files2.trim()).toBe('');
    // restoring s1 must not overwrite the (now big, unsnapshotted) small.txt
    const r = await store.restore('p1', work, s1.id, s2.id);
    expect(r.skipped).toEqual(['small.txt']);
    expect(readFileSync(join(work, 'small.txt')).length).toBe(2048);
    // shrinks below the cap again: taken again
    truncateSync(join(work, 'small.txt'), 10);
    const s3 = await store.snapshot('p1', work, { reason: 'check' });
    const files3 = execFileSync('git', ['ls-tree', '-r', '--name-only', s3.tree], { env: { ...process.env, GIT_DIR: store.gitDir('p1') } }).toString();
    expect(files3.trim()).toBe('small.txt');
  });

  it('honours the folder .gitignore and the default excludes (.env, node_modules), and skips nested repositories', async () => {
    writeFileSync(join(work, '.gitignore'), 'out/\n');
    mkdirSync(join(work, 'out'));
    writeFileSync(join(work, 'out', 'gen.js'), 'x');
    writeFileSync(join(work, '.env'), 'SECRET=1');
    writeFileSync(join(work, '.env.example'), 'SECRET=');
    mkdirSync(join(work, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(work, 'node_modules', 'pkg', 'i.js'), 'x');
    mkdirSync(join(work, 'nested'));
    execFileSync('git', ['init', '-q'], { cwd: join(work, 'nested') });
    writeFileSync(join(work, 'nested', 'n.txt'), 'n');
    writeFileSync(join(work, 'keep.md'), 'k');
    const s = await store.snapshot('p1', work, { reason: 'check' });
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', s.tree], { env: { ...process.env, GIT_DIR: store.gitDir('p1') } }).toString().trim().split('\n').sort();
    expect(files).toEqual(['.env.example', '.gitignore', 'keep.md']);
  });

  it('works inside a git repository without touching its .git', async () => {
    execFileSync('git', ['init', '-q'], { cwd: work });
    writeFileSync(join(work, 'f.txt'), 'f');
    const gitBefore = listing(join(work, '.git'));
    const s = await store.snapshot('p1', work, { reason: 'check' });
    expect(listing(join(work, '.git'))).toEqual(gitBefore);
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', s.tree], { env: { ...process.env, GIT_DIR: store.gitDir('p1') } }).toString().trim();
    expect(files).toBe('f.txt');
  });

  it('keeps symlinks as links and restores them', async () => {
    writeFileSync(join(work, 'target.txt'), 't');
    symlinkSync('target.txt', join(work, 'link'));
    const s1 = await store.snapshot('p1', work, { reason: 'check' });
    rmSync(join(work, 'link'));
    const s2 = await store.snapshot('p1', work, { reason: 'check' });
    await store.restore('p1', work, s1.id, s2.id);
    expect(readFileSync(join(work, 'link'), 'utf8')).toBe('t');
  });

  it('prunes snapshots and turn records older than the cut-off', async () => {
    let t = 1_000;
    store = new ShadowStore({ root: join(base, 'data', 'snapshots'), log: () => undefined, now: () => t });
    writeFileSync(join(work, 'a'), '1');
    const old = await store.snapshot('p1', work, { reason: 'check' });
    await store.record('p1', { kind: 'turn', sessionId: 's', messageId: 'm-old', startedAt: 1_000, start: old.id, startValid: true });
    t = 5_000;
    writeFileSync(join(work, 'a'), '2');
    const fresh = await store.snapshot('p1', work, { reason: 'check' });
    await store.record('p1', { kind: 'turn', sessionId: 's', messageId: 'm-new', startedAt: 5_000, start: fresh.id, startValid: true });
    const r = await store.prune('p1', 3_000);
    expect(r.dropped).toBe(1);
    expect(store.entries('p1').map((e) => e.id)).toEqual([fresh.id]);
    expect(store.turn('p1', 's', 'm-old').turn).toBeUndefined();
    expect(store.turn('p1', 's', 'm-new').turn?.start).toBe(fresh.id);
    const gone = (() => { try { execFileSync('git', ['cat-file', '-e', old.id], { env: { ...process.env, GIT_DIR: store.gitDir('p1') }, stdio: 'ignore' }); return false; } catch { return true; } })();
    expect(gone).toBe(true);
  });

  it('fails cleanly (throws) when the folder is gone', async () => {
    await expect(store.snapshot('p1', join(base, 'missing'), { reason: 'check' })).rejects.toThrow(/gone/);
  });

  it('escapes literal ignore lines', () => {
    expect(literalIgnore('a*b?.txt')).toBe('/a\\*b\\?.txt');
    expect(literalIgnore('!x')).toBe('/\\!x');
    expect(literalIgnore('dir/[x].bin')).toBe('/dir/\\[x\\].bin');
  });
});
