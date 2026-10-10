import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DIFFS } from '@idx/protocol/config';
import { TurnSnapshots } from '../src/sessions/turn-snapshots.js';

let root: string;
let work: string;
let snaps: TurnSnapshots;

const git = (...args: string[]) => execFileSync('git', ['-C', work, ...args], { stdio: 'pipe' });
function initRepo(): void {
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'T');
  git('config', 'commit.gpgsign', 'false');
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-snap-')));
  work = join(root, 'work');
  mkdirSync(work);
  snaps = new TurnSnapshots(join(root, 'data', DIFFS.dirName), () => undefined);
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('TurnSnapshots', () => {
  it('diffs a hook-snapshotted edit and a new file in a non-repo project', async () => {
    writeFileSync(join(work, 'a.txt'), 'one\ntwo\nthree\n');
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', join(work, 'a.txt'));
    writeFileSync(join(work, 'a.txt'), 'one\nTWO\nthree\n');
    snaps.fileWillChange('s1', join(work, 'new.md'));
    writeFileSync(join(work, 'new.md'), 'hello\nworld\n');
    expect(await snaps.finishTurn('s1', 'turn:r1', [join(work, 'a.txt'), join(work, 'new.md')])).toBe(true);
    // Later turns change the file again: the stored turn keeps its own after-state.
    writeFileSync(join(work, 'a.txt'), 'changed again\n');
    const diffs = await snaps.diff('s1', 'turn:r1', work);
    expect(diffs?.map((d) => [d.path, d.add, d.del])).toEqual([['a.txt', 1, 1], ['new.md', 2, 0]]);
    expect(diffs?.[0]?.patch).toContain('--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three');
    expect(diffs?.[1]?.patch).toContain('--- /dev/null\n+++ b/new.md\n');
  });

  it('falls back to git HEAD for a clean tracked file the hook did not see', async () => {
    initRepo();
    writeFileSync(join(work, 'a.txt'), 'base\n');
    writeFileSync(join(work, 'dirty.txt'), 'base\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    writeFileSync(join(work, 'dirty.txt'), 'local edit\n');
    snaps.beginTurn('s1', work);
    await snaps.whenReady('s1');
    writeFileSync(join(work, 'a.txt'), 'base\nmore\n');
    writeFileSync(join(work, 'dirty.txt'), 'local edit\nclaude edit\n');
    expect(await snaps.finishTurn('s1', 'turn:r2', [join(work, 'a.txt'), join(work, 'dirty.txt')])).toBe(true);
    const diffs = await snaps.diff('s1', 'turn:r2', work);
    // dirty.txt was already modified before the turn and the hook never saw it: its pre-turn
    // content is unknown, so it is left out rather than shown wrong.
    expect(diffs?.map((d) => [d.path, d.add, d.del])).toEqual([['a.txt', 1, 0]]);
  });

  it('reports binary and too-large files without a patch', async () => {
    writeFileSync(join(work, 'img.bin'), Buffer.from([0, 1, 2, 3]));
    writeFileSync(join(work, 'big.txt'), 'x'.repeat(DIFFS.maxFileBytes + 1));
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', join(work, 'img.bin'));
    snaps.fileWillChange('s1', join(work, 'big.txt'));
    writeFileSync(join(work, 'img.bin'), Buffer.from([0, 9, 9]));
    expect(await snaps.finishTurn('s1', 'turn:r3', [join(work, 'img.bin'), join(work, 'big.txt')])).toBe(true);
    const diffs = await snaps.diff('s1', 'turn:r3', work);
    expect(diffs).toEqual([
      { path: 'img.bin', patch: '', add: 0, del: 0, kind: 'binary' },
      { path: 'big.txt', patch: '', add: 0, del: 0, kind: 'too_large' },
    ]);
  });

  it('is unavailable when nothing was captured, and for unknown turns', async () => {
    writeFileSync(join(work, 'a.txt'), 'x\n');
    snaps.beginTurn('s1', work);
    writeFileSync(join(work, 'a.txt'), 'y\n');
    expect(await snaps.finishTurn('s1', 'turn:r4', [join(work, 'a.txt')])).toBe(false);
    expect(await snaps.diff('s1', 'turn:r4', work)).toBeNull();
    expect(await snaps.diff('s1', 'turn:nope', work)).toBeNull();
  });

  it('a new turn starts clean once the previous one finished', async () => {
    writeFileSync(join(work, 'a.txt'), '1\n');
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', join(work, 'a.txt'));
    writeFileSync(join(work, 'a.txt'), '2\n');
    await snaps.finishTurn('s1', 'turn:t1', [join(work, 'a.txt')]);
    snaps.beginTurn('s1', work);
    snaps.fileWillChange('s1', join(work, 'a.txt'));
    writeFileSync(join(work, 'a.txt'), '3\n');
    await snaps.finishTurn('s1', 'turn:t2', [join(work, 'a.txt')]);
    expect((await snaps.diff('s1', 'turn:t2', work))?.[0]?.patch).toContain('-2\n+3');
    expect((await snaps.diff('s1', 'turn:t1', work))?.[0]?.patch).toContain('-1\n+2');
  });
});
