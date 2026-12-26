import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DIFFS } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import { TurnSnapshots } from '../sessions/turn-snapshots.js';
import { hunkHashes } from './hunks.js';
import { folderPath, PathRefused } from './safe-path.js';
import { UNDO_DIR } from './undo-store.js';

/**
 * IDX-1166 lane B: reverting what an agent changed, and putting the revert back. Negative cases first: every refusal is checked by
 * reading the file bytes afterwards (nothing written), not only by the error.
 */

let root: string;
let work: string;
let outside: string;
let snaps: TurnSnapshots;
let clock = 1_000;

const read = (f: string): string => readFileSync(join(work, f), 'utf8');
const put = (f: string, text: string | Buffer): void => { mkdirSync(join(work, f, '..'), { recursive: true }); writeFileSync(join(work, f), text); };
const opts = { undo: true } as const;

/** One finished turn: each file is copied before the agent writes it (`edits` maps a path to its new content, `null` deletes it). */
async function turn(id: string, edits: Record<string, string | Buffer | null>, session = 's1'): Promise<void> {
  snaps.beginTurn(session, work);
  for (const f of Object.keys(edits)) snaps.fileWillChange(session, join(work, f));
  for (const [f, v] of Object.entries(edits)) {
    if (v === null) rmSync(join(work, f)); else put(f, v);
  }
  expect(await snaps.finishTurn(session, id, Object.keys(edits).map((f) => join(work, f)))).toBe(true);
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-rev-')));
  work = join(root, 'work');
  outside = join(root, 'outside');
  mkdirSync(work);
  mkdirSync(outside);
  snaps = new TurnSnapshots(join(root, 'data', DIFFS.dirName), () => undefined, () => (clock += 1));
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('revert acts on the file as it is now (negatives)', () => {
  it('this turn: refuses a hunk the agent edited since, and the file is not touched', async () => {
    put('a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n');
    await turn('t1', { 'a.txt': 'one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\nnine\nTEN\n' });
    // a later turn edits the region of the first change
    put('a.txt', 'one\nTWO changed again\nthree\nfour\nfive\nsix\nseven\neight\nnine\nTEN\n');
    const before = readFileSync(join(work, 'a.txt'));
    const r = await snaps.revert('s1', 't1', work, 'a.txt', 0, opts);
    expect(r).toEqual({ ok: false, reason: 'changed' });
    expect(readFileSync(join(work, 'a.txt')).equals(before)).toBe(true);
    // the other hunk is in the same file but the rest of the file is no longer the turn's end: also refused (never relocated)
    expect(await snaps.revert('s1', 't1', work, 'a.txt', 1, opts)).toEqual({ ok: false, reason: 'changed' });
    expect(readFileSync(join(work, 'a.txt')).equals(before)).toBe(true);
    expect(snaps.undo.list('s1')).toEqual([]); // nothing was replaced, so no undo copy is kept
  });

  it('this turn: refuses the whole file once it differs from what the turn left', async () => {
    put('a.txt', 'v1\n');
    await turn('t1', { 'a.txt': 'v2\n' });
    put('a.txt', 'v3\n');
    expect(await snaps.revert('s1', 't1', work, 'a.txt', undefined, opts)).toEqual({ ok: false, reason: 'changed' });
    expect(read('a.txt')).toBe('v3\n');
  });

  it('the service words for a refused hunk are the spec\'s', () => {
    expect(REVIEW.copy.revertRefused).toBe('This file changed again after the reply. Undo it under “Since last commit”.');
  });

  it('a hunk hash that is not in the diff refuses (the diff changed since the owner saw it)', async () => {
    put('a.txt', 'a\nb\nc\n');
    await turn('t1', { 'a.txt': 'a\nB\nc\n' });
    expect(await snaps.revert('s1', 't1', work, 'a.txt', undefined, { hunkHash: 'f'.repeat(40), undo: true })).toEqual({ ok: false, reason: 'stale' });
    expect(read('a.txt')).toBe('a\nB\nc\n');
    // a hash of the right hunk with the wrong index is also refused
    const view = await snaps.changes('s1', 't1', work);
    const good = view!.files[0]!.hunkHashes![0]!;
    expect(await snaps.revert('s1', 't1', work, 'a.txt', 3, { hunkHash: good, undo: true })).toEqual({ ok: false, reason: 'stale' });
    expect(read('a.txt')).toBe('a\nB\nc\n');
    // the right hash works, found by hash alone
    const ok = await snaps.revert('s1', 't1', work, 'a.txt', undefined, { hunkHash: good, undo: true });
    expect(ok).toMatchObject({ ok: true, reverted: 'hunk' });
    expect(read('a.txt')).toBe('a\nb\nc\n');
  });

  it('refuses a hunk while whitespace is hidden: those hashes never name a real hunk', async () => {
    put('a.txt', 'x = 1\ny = 2\nz = 3\n');
    await turn('t1', { 'a.txt': 'x = 1\ny  =  2\nz = 4\n' });
    const hidden = await snaps.changes('s1', 't1', work, { ignoreWhitespace: true });
    const shown = await snaps.changes('s1', 't1', work);
    const wsHash = hidden!.files[0]!.hunkHashes![0]!;
    expect(shown!.files[0]!.hunkHashes).not.toContain(wsHash);
    expect(await snaps.revert('s1', 't1', work, 'a.txt', undefined, { hunkHash: wsHash, undo: true })).toEqual({ ok: false, reason: 'stale' });
    expect(read('a.txt')).toBe('x = 1\ny  =  2\nz = 4\n');
  });

  it('revert file never deletes a file the turn did not create', async () => {
    put('keep.txt', 'mine\n');
    await turn('t1', { 'keep.txt': 'edited\n' });
    const r = await snaps.revert('s1', 't1', work, 'keep.txt', undefined, opts);
    expect(r).toMatchObject({ ok: true, reverted: 'file' });
    expect(existsSync(join(work, 'keep.txt'))).toBe(true);
    expect(read('keep.txt')).toBe('mine\n');
    // only a file the turn created goes away, and only while it is what the turn left
    await turn('t2', { 'new.txt': 'fresh\n' }, 's2');
    put('new.txt', 'fresh, then the owner typed\n');
    expect(await snaps.revert('s2', 't2', work, 'new.txt', undefined, opts)).toEqual({ ok: false, reason: 'changed' });
    expect(read('new.txt')).toBe('fresh, then the owner typed\n');
  });
});

describe('nothing outside the chat\'s folder is read or written', () => {
  it('folderPath refuses traversal, absolute paths, NUL, a rename\'s ".." and links that leave', () => {
    put('ok.txt', 'x');
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    symlinkSync(join(outside, 'secret.txt'), join(work, 'link.txt'));
    symlinkSync(outside, join(work, 'linkdir'));
    const refused = (p: string): string | null => { try { folderPath(work, p); return null; } catch (e) { return e instanceof PathRefused ? e.code : 'other'; } };
    expect(refused('../outside/secret.txt')).toBe('traversal');
    expect(refused('a/../../outside/secret.txt')).toBe('traversal');
    expect(refused('..')).toBe('traversal');
    expect(refused(join(outside, 'secret.txt'))).toBe('absolute');
    expect(refused('/etc/passwd')).toBe('absolute');
    expect(refused('ok.txt\0.png')).toBe('traversal');
    expect(refused('')).toBe('empty');
    expect(refused('link.txt')).toBe('symlink');
    expect(refused('linkdir/secret.txt')).toBe('outside');
    expect(refused('linkdir/new.txt')).toBe('outside');
    expect(refused('ok.txt')).toBeNull();
    expect(refused(join(work, 'ok.txt'))).toBeNull(); // an absolute path to a file inside is fine
    expect(folderPath(work, join(work, 'ok.txt')).rel).toBe('ok.txt');
    // a path below folders that do not exist yet keeps its whole path (a revert may recreate them)
    expect(folderPath(work, 'new/dir/x.txt').rel).toBe('new/dir/x.txt');
    // a dangling link in the middle is never followed
    symlinkSync(join(outside, 'not-there'), join(work, 'dangling'));
    expect(refused('dangling/x.txt')).toBe('symlink');
  });

  it('a turn that edited a file outside the folder lists it but can never revert it', async () => {
    const stray = join(outside, 'stray.txt');
    writeFileSync(stray, 'before\n');
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', stray);
    writeFileSync(stray, 'after\n');
    expect(await snaps.finishTurn('s1', 't1', [stray])).toBe(true);
    expect(await snaps.revert('s1', 't1', work, stray, undefined, opts)).toEqual({ ok: false, reason: 'outside' });
    expect(readFileSync(stray, 'utf8')).toBe('after\n');
    expect(snaps.undo.list('s1')).toEqual([]);
  });

  it('a file that is a symbolic link out of the folder is never written through', async () => {
    writeFileSync(join(outside, 'target.txt'), 'outside before\n');
    put('real.txt', 'inside\n');
    await turn('t1', { 'real.txt': 'inside edited\n' });
    // the owner replaces the file by a link that points out of the folder
    rmSync(join(work, 'real.txt'));
    symlinkSync(join(outside, 'target.txt'), join(work, 'real.txt'));
    const r = await snaps.revert('s1', 't1', work, 'real.txt', undefined, opts);
    expect(r.ok).toBe(false);
    expect(readFileSync(join(outside, 'target.txt'), 'utf8')).toBe('outside before\n');
  });

  it('a directory that is a link out of the folder is never created into', async () => {
    put('d/gone.txt', 'was here\n');
    await turn('t1', { 'd/gone.txt': null });
    rmSync(join(work, 'd'), { recursive: true });
    symlinkSync(outside, join(work, 'd'));
    const r = await snaps.revert('s1', 't1', work, 'd/gone.txt', undefined, opts);
    expect(r.ok).toBe(false);
    expect(existsSync(join(outside, 'gone.txt'))).toBe(false);
  });

  it('an undo token is only a name: path tricks and unknown tokens do nothing', () => {
    writeFileSync(join(outside, 'x'), 'keep');
    expect(() => snaps.undo.undo('s1', '../../outside')).toThrow();
    expect(() => snaps.undo.undo('s1', '')).toThrow();
    expect(() => snaps.undo.undo('s1', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')).toThrow(/no longer/);
    expect(readFileSync(join(outside, 'x'), 'utf8')).toBe('keep');
  });
});

describe('every revert can be undone, byte for byte', () => {
  it('a modified file comes back with its bytes and its mode; a second undo is refused', async () => {
    const bytes = Buffer.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0xc3, 0xa9, 0x0a]);
    put('run.sh', 'old\n');
    chmodSync(join(work, 'run.sh'), 0o755);
    await turn('t1', { 'run.sh': bytes });
    chmodSync(join(work, 'run.sh'), 0o755);
    const r = await snaps.revert('s1', 't1', work, 'run.sh', undefined, opts);
    expect(r).toMatchObject({ ok: true, reverted: 'file' });
    const token = (r as { undoToken: string }).undoToken;
    expect(read('run.sh')).toBe('old\n');
    expect(snaps.undo.undo('s1', token).path).toBe(join(work, 'run.sh'));
    expect(readFileSync(join(work, 'run.sh')).equals(bytes)).toBe(true);
    expect(statSync(join(work, 'run.sh')).mode & 0o777).toBe(0o755);
    expect(() => snaps.undo.undo('s1', token)).toThrow(/no longer/);
  });

  it('a hunk revert is undone to the exact bytes, CRLF and a missing final newline kept', async () => {
    put('c.txt', 'a\r\nb\r\nc');
    await turn('t1', { 'c.txt': 'a\r\nB\r\nc' });
    const r = await snaps.revert('s1', 't1', work, 'c.txt', 0, opts);
    expect(r).toMatchObject({ ok: true, reverted: 'hunk' });
    expect(readFileSync(join(work, 'c.txt')).toString('latin1')).toBe('a\r\nb\r\nc');
    snaps.undo.undo('s1', (r as { undoToken: string }).undoToken);
    expect(readFileSync(join(work, 'c.txt')).toString('latin1')).toBe('a\r\nB\r\nc');
  });

  it('a deleted file comes back (with its mode) and an undo of that puts the deletion back', async () => {
    put('gone.sh', 'echo hi\n');
    chmodSync(join(work, 'gone.sh'), 0o750);
    await turn('t1', { 'gone.sh': null });
    const r = await snaps.revert('s1', 't1', work, 'gone.sh', undefined, opts);
    expect(r).toMatchObject({ ok: true });
    expect(read('gone.sh')).toBe('echo hi\n');
    expect(statSync(join(work, 'gone.sh')).mode & 0o777).toBe(0o750);
    snaps.undo.undo('s1', (r as { undoToken: string }).undoToken);
    expect(existsSync(join(work, 'gone.sh'))).toBe(false);
  });

  it('a created file goes away, and its undo recreates it with its bytes and mode', async () => {
    await turn('t1', { 'made.txt': 'brand new\n' });
    chmodSync(join(work, 'made.txt'), 0o640);
    const r = await snaps.revert('s1', 't1', work, 'made.txt', undefined, opts);
    expect(r).toMatchObject({ ok: true });
    expect(existsSync(join(work, 'made.txt'))).toBe(false);
    snaps.undo.undo('s1', (r as { undoToken: string }).undoToken);
    expect(read('made.txt')).toBe('brand new\n');
    expect(statSync(join(work, 'made.txt')).mode & 0o777).toBe(0o640);
  });

  it('a rename reverts as one (the new file goes, the old one returns) and undoes as one', async () => {
    put('old.txt', 'same bytes\nline 2\n');
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', join(work, 'old.txt'));
    snaps.fileWillChange('s1', join(work, 'new.txt'));
    renameSync(join(work, 'old.txt'), join(work, 'new.txt'));
    expect(await snaps.finishTurn('s1', 't1', [join(work, 'old.txt'), join(work, 'new.txt')])).toBe(true);
    const view = await snaps.changes('s1', 't1', work);
    expect(view!.files).toHaveLength(1);
    expect(view!.files[0]).toMatchObject({ path: 'new.txt', oldPath: 'old.txt', status: 'renamed' });
    const r = await snaps.revert('s1', 't1', work, 'new.txt', undefined, opts);
    expect(r).toMatchObject({ ok: true, reverted: 'file' });
    expect(existsSync(join(work, 'new.txt'))).toBe(false);
    expect(read('old.txt')).toBe('same bytes\nline 2\n');
    snaps.undo.undo('s1', (r as { undoToken: string }).undoToken);
    expect(existsSync(join(work, 'old.txt'))).toBe(false);
    expect(read('new.txt')).toBe('same bytes\nline 2\n');
  });

  it('an undo is refused (nothing written) once the file changed after the revert', async () => {
    put('a.txt', 'one\n');
    await turn('t1', { 'a.txt': 'two\n' });
    const r = await snaps.revert('s1', 't1', work, 'a.txt', undefined, opts);
    put('a.txt', 'one, then edited by hand\n');
    expect(() => snaps.undo.undo('s1', (r as { undoToken: string }).undoToken)).toThrow(/changed since that revert/);
    expect(read('a.txt')).toBe('one, then edited by hand\n');
    // and the token is kept: the owner can still see that the undo was refused (nothing was consumed)
    expect(snaps.undo.list('s1')).toHaveLength(1);
  });

  it('a revert that cannot save its undo copy writes nothing', async () => {
    put('a.txt', 'one\n');
    await turn('t1', { 'a.txt': 'two\n' });
    // the undo folder's parent is a file, so the copy cannot be made
    const dir = join(root, 'data', DIFFS.dirName, 's1');
    writeFileSync(join(dir, UNDO_DIR), 'in the way');
    const r = await snaps.revert('s1', 't1', work, 'a.txt', undefined, opts);
    expect(r).toEqual({ ok: false, reason: 'no_undo' });
    expect(read('a.txt')).toBe('two\n');
  });
});

describe('files that are hard to handle are never corrupted', () => {
  it('a binary file reverts as a whole, byte for byte, and a hunk revert on it is not offered', async () => {
    const before = Buffer.from([0, 1, 2, 3, 255, 254]);
    const after = Buffer.from([0, 9, 9, 9, 255, 254]);
    put('b.bin', before);
    await turn('t1', { 'b.bin': after });
    const view = await snaps.changes('s1', 't1', work);
    expect(view!.files[0]).toMatchObject({ path: 'b.bin', kind: 'binary', status: 'modified' });
    expect(view!.files[0]!.hunkHashes).toBeUndefined();
    expect(await snaps.revert('s1', 't1', work, 'b.bin', 0, opts)).toMatchObject({ ok: false });
    expect(readFileSync(join(work, 'b.bin')).equals(after)).toBe(true);
    expect(await snaps.revert('s1', 't1', work, 'b.bin', undefined, opts)).toMatchObject({ ok: true });
    expect(readFileSync(join(work, 'b.bin')).equals(before)).toBe(true);
  });

  it('a file over the size limit is listed as too large and is never reverted (no copy of it exists)', async () => {
    const big = Buffer.alloc(DIFFS.maxFileBytes + 10, 'a');
    put('big.txt', 'small\n');
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', join(work, 'big.txt'));
    put('big.txt', big);
    expect(await snaps.finishTurn('s1', 't1', [join(work, 'big.txt')])).toBe(true);
    const view = await snaps.changes('s1', 't1', work);
    expect(view!.files[0]).toMatchObject({ path: 'big.txt', kind: 'too_large', patch: '' });
    expect(await snaps.revert('s1', 't1', work, 'big.txt', undefined, opts)).toEqual({ ok: false, reason: 'unsupported' });
    expect(readFileSync(join(work, 'big.txt')).equals(big)).toBe(true);
  });

  it('a text file that is not valid UTF-8 is reverted whole, never by hunk (a decode would change its bytes)', async () => {
    const latin = Buffer.from('caf\xe9\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n', 'latin1');
    const edited = Buffer.from(latin.toString('latin1').replace('line 10', 'LINE 10'), 'latin1');
    put('l.txt', latin);
    await turn('t1', { 'l.txt': edited });
    expect(await snaps.revert('s1', 't1', work, 'l.txt', 0, opts)).toEqual({ ok: false, reason: 'unsupported' });
    expect(readFileSync(join(work, 'l.txt')).equals(edited)).toBe(true);
    expect(await snaps.revert('s1', 't1', work, 'l.txt', undefined, opts)).toMatchObject({ ok: true });
    expect(readFileSync(join(work, 'l.txt')).equals(latin)).toBe(true);
  });

  it('a file that no longer exists: the hunk and the whole file are refused as changed, nothing is created', async () => {
    put('a.txt', 'x\ny\n');
    await turn('t1', { 'a.txt': 'x\nY\n' });
    rmSync(join(work, 'a.txt'));
    expect(await snaps.revert('s1', 't1', work, 'a.txt', 0, opts)).toEqual({ ok: false, reason: 'changed' });
    expect(await snaps.revert('s1', 't1', work, 'a.txt', undefined, opts)).toEqual({ ok: false, reason: 'changed' });
    expect(existsSync(join(work, 'a.txt'))).toBe(false);
    expect(await snaps.revert('s1', 't1', work, 'nope.txt', undefined, opts)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('hunk hashes name hunks: same text, same hash; a change anywhere in the hunk, another', () => {
    const p = '--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n+B\n@@ -9,1 +9,1 @@\n-x\n+y\n';
    const h = hunkHashes(p);
    expect(h).toHaveLength(2);
    expect(hunkHashes(p)).toEqual(h);
    expect(hunkHashes(p.replace('+B', '+C'))[0]).not.toBe(h[0]);
    expect(hunkHashes(p.replace('+B', '+C'))[1]).toBe(h[1]);
  });
});

describe('clean-up', () => {
  it('keeps the newest 20 undo copies per chat and drops the rest with their files', async () => {
    put('a.txt', 'v0\n');
    let last = '';
    for (let i = 1; i <= REVIEW.undoCopiesPerChat + 5; i++) {
      await turn(`t${i}`, { 'a.txt': `v${i}\n` });
      const r = await snaps.revert('s1', `t${i}`, work, 'a.txt', undefined, opts);
      expect(r).toMatchObject({ ok: true });
      last = (r as { undoToken: string }).undoToken;
    }
    const kept = snaps.undo.list('s1');
    expect(kept).toHaveLength(REVIEW.undoCopiesPerChat);
    expect(kept[0]!.token).toBe(last);
    expect(readdirSync(join(root, 'data', DIFFS.dirName, 's1', UNDO_DIR))).toHaveLength(REVIEW.undoCopiesPerChat);
  });

  it('turn pruning (100 turns) never removes what an open undo token needs', async () => {
    put('a.txt', 'v0\n');
    await turn('t0', { 'a.txt': 'v1\n' });
    const r = await snaps.revert('s1', 't0', work, 'a.txt', undefined, opts);
    const token = (r as { undoToken: string }).undoToken;
    for (let i = 1; i <= DIFFS.maxTurnsPerSession + 3; i++) await turn(`p${i}`, { [`f${i}.txt`]: `x${i}\n` });
    const dirs = readdirSync(join(root, 'data', DIFFS.dirName, 's1'));
    expect(dirs.filter((d) => d !== UNDO_DIR)).toHaveLength(DIFFS.maxTurnsPerSession);
    expect(dirs).toContain(UNDO_DIR);
    expect(snaps.undo.undo('s1', token).path).toBe(join(work, 'a.txt'));
    expect(read('a.txt')).toBe('v1\n');
  });

  it('a turn whose id is "undo" does not collide with the undo folder', async () => {
    put('a.txt', 'v0\n');
    await turn('undo', { 'a.txt': 'v1\n' });
    const r = await snaps.revert('s1', 'undo', work, 'a.txt', undefined, opts);
    expect(r).toMatchObject({ ok: true });
    expect(snaps.undo.list('s1')).toHaveLength(1);
  });

  it('removing the chat removes its undo copies', async () => {
    put('a.txt', 'v0\n');
    await turn('t1', { 'a.txt': 'v1\n' });
    await snaps.revert('s1', 't1', work, 'a.txt', undefined, opts);
    snaps.removeSession('s1');
    expect(existsSync(join(root, 'data', DIFFS.dirName, 's1'))).toBe(false);
    expect(snaps.undo.size('s1')).toBe(0);
  });

  it('sweep removes the undo folder of a chat that no longer exists and keeps the others', async () => {
    put('a.txt', 'v0\n');
    await turn('t1', { 'a.txt': 'v1\n' }, 'gone');
    await snaps.revert('gone', 't1', work, 'a.txt', undefined, opts);
    put('b.txt', 'v0\n');
    await turn('t2', { 'b.txt': 'v1\n' }, 'alive');
    await snaps.revert('alive', 't2', work, 'b.txt', undefined, opts);
    snaps.undo.sweep(new Set(['alive']));
    expect(snaps.undo.list('gone')).toEqual([]);
    expect(snaps.undo.list('alive')).toHaveLength(1);
  });
});
