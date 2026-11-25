import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DIFFS } from '@idx/protocol/config';
import { appendFileSync } from 'node:fs';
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

  it('IDX-1411: a guard that cannot check at the end of a turn never turns a tracked file into "did not exist" (Undo must not delete it)', async () => {
    initRepo();
    writeFileSync(join(work, 'tracked.txt'), 'base\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    snaps.beginTurn('s1', work);
    await (snaps as unknown as { pending: Map<string, { git: Promise<unknown> }> }).pending.get('s1')!.git;
    writeFileSync(join(work, 'tracked.txt'), 'edited by the agent\n'); // no pre-edit hook saw it
    // After the git state was read, the folder's config grows past what the guard will list: git is not started any more.
    appendFileSync(join(work, '.git', 'config'), Array.from({ length: 2600 }, (_, i) => `[filter "d${i}"]\n\tclean = cat\n`).join(''));
    snaps.fileWillChange('s1', join(work, 'new.txt'));
    writeFileSync(join(work, 'new.txt'), 'x\n');
    await snaps.finishTurn('s1', 'turn:r1', [join(work, 'tracked.txt')]);
    const diffs = await snaps.diff('s1', 'turn:r1', work);
    // Unknown before-state: the file is not recorded as "absent", so no undo can delete it.
    expect((diffs ?? []).map((d) => d.path)).not.toContain('tracked.txt');
    expect(readFileSync(join(work, 'tracked.txt'), 'utf8')).toBe('edited by the agent\n');
  }, 30_000);

  it('IDX-1411: only exit 1 from rev-parse HEAD means no HEAD; a refused start or a kill makes the git state unknown', async () => {
    initRepo();
    type Probe = { git: (args: string[], cwd: string, max: number) => Promise<{ code: number; stdout: Buffer }>; probeGit: (cwd: string) => Promise<{ head: boolean } | null> };
    const probe = snaps as unknown as Probe;
    const real = probe.git.bind(snaps);
    expect((await probe.probeGit(work))?.head).toBe(false); // no commit yet: exit 1, a true "no HEAD"
    for (const code of [-1, -2, 128]) {
      probe.git = async (args, cwd, max) => (args.includes('--verify') ? { code, stdout: Buffer.from('') } : real(args, cwd, max));
      expect(await probe.probeGit(work), `code ${code}`).toBeNull();
    }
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

describe('TurnSnapshots revert (audit Later)', () => {
  const read = (p: string) => readFileSync(join(work, p), 'utf8');
  const lines = (n: number, edit: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
  async function turn(files: Record<string, string | null>, id = 'turn:r1') {
    snaps.beginTurn('s1', work);
    for (const [p, next] of Object.entries(files)) {
      snaps.fileWillChange('s1', join(work, p));
      if (next === null) rmSync(join(work, p)); else writeFileSync(join(work, p), next);
    }
    expect(await snaps.finishTurn('s1', id, Object.keys(files).map((p) => join(work, p)))).toBe(true);
  }

  it('reverts a whole file to its pre-turn content, and deletes a file the turn created', async () => {
    writeFileSync(join(work, 'a.txt'), 'one\ntwo\n');
    await turn({ 'a.txt': 'one\nTWO\n', 'new.md': 'hello\n' });
    expect(await snaps.revert('s1', 'turn:r1', work, 'a.txt')).toEqual({ ok: true, reverted: 'file' });
    expect(read('a.txt')).toBe('one\ntwo\n');
    expect(await snaps.revert('s1', 'turn:r1', work, 'new.md')).toEqual({ ok: true, reverted: 'file' });
    expect(existsSync(join(work, 'new.md'))).toBe(false);
  });

  it('restores a file the turn deleted', async () => {
    writeFileSync(join(work, 'gone.txt'), 'keep me\n');
    await turn({ 'gone.txt': null });
    expect(await snaps.revert('s1', 'turn:r1', work, 'gone.txt')).toEqual({ ok: true, reverted: 'file' });
    expect(read('gone.txt')).toBe('keep me\n');
  });

  it('refuses a whole-file revert when the file changed since the turn', async () => {
    writeFileSync(join(work, 'a.txt'), 'one\n');
    await turn({ 'a.txt': 'two\n' });
    writeFileSync(join(work, 'a.txt'), 'three\n');
    expect(await snaps.revert('s1', 'turn:r1', work, 'a.txt')).toEqual({ ok: false, reason: 'changed' });
    expect(read('a.txt')).toBe('three\n');
    expect(await snaps.revert('s1', 'turn:r1', work, 'nope.txt')).toEqual({ ok: false, reason: 'not_found' });
    expect(await snaps.revert('s1', 'turn:none', work, 'a.txt')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('reverts one hunk at a time, in any order; a hunk already reverted no longer applies', async () => {
    writeFileSync(join(work, 'big.txt'), lines(40));
    await turn({ 'big.txt': lines(40, { 5: 'FIVE', 30: 'THIRTY' }) });
    const diff = (await snaps.diff('s1', 'turn:r1', work))![0]!;
    expect(diff.patch.match(/^@@/gm)).toHaveLength(2);
    expect(await snaps.revert('s1', 'turn:r1', work, 'big.txt', 1)).toEqual({ ok: true, reverted: 'hunk' });
    expect(read('big.txt')).toBe(lines(40, { 5: 'FIVE' }));
    expect(await snaps.revert('s1', 'turn:r1', work, 'big.txt', 0)).toEqual({ ok: true, reverted: 'hunk' });
    expect(read('big.txt')).toBe(lines(40));
    expect(await snaps.revert('s1', 'turn:r1', work, 'big.txt', 0)).toEqual({ ok: false, reason: 'changed' });
    expect(await snaps.revert('s1', 'turn:r1', work, 'big.txt', 7)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('never relocates a hunk: any edit outside the reverted hunks since the turn refuses, and nothing is written', async () => {
    writeFileSync(join(work, 'big.txt'), lines(40));
    await turn({ 'big.txt': lines(40, { 5: 'FIVE', 30: 'THIRTY' }) });
    const moved = `new top\n${lines(40, { 5: 'FIVE', 30: 'THIRTY' })}`;
    writeFileSync(join(work, 'big.txt'), moved);
    expect(await snaps.revert('s1', 'turn:r1', work, 'big.txt', 1)).toEqual({ ok: false, reason: 'changed' });
    expect(read('big.txt')).toBe(moved);
  });

  it('verifier repro: two identical blocks, the turn changed A, the user then edited A and made B look like the turn\'s A → refuses', async () => {
    const block = (y: string) => ['x', y, 'z'];
    const file = (a: string, b: string) => [...block(a), ...Array.from({ length: 12 }, (_, i) => `gap ${i}`), ...block(b)].join('\n') + '\n';
    writeFileSync(join(work, 'twin.txt'), file('y', 'y'));
    await turn({ 'twin.txt': file('Y', 'y') });
    // Later, by hand: A changed again, and B now holds exactly the turn's new lines for A.
    writeFileSync(join(work, 'twin.txt'), file('30', 'Y'));
    expect(await snaps.revert('s1', 'turn:r1', work, 'twin.txt', 0)).toEqual({ ok: false, reason: 'changed' });
    expect(read('twin.txt')).toBe(file('30', 'Y'));
    // The same edit to B alone (A intact) is outside the hunk: still refused.
    writeFileSync(join(work, 'twin.txt'), file('Y', '20'));
    expect(await snaps.revert('s1', 'turn:r1', work, 'twin.txt', 0)).toEqual({ ok: false, reason: 'changed' });
    writeFileSync(join(work, 'twin.txt'), file('Y', 'y'));
    expect(await snaps.revert('s1', 'turn:r1', work, 'twin.txt', 0)).toEqual({ ok: true, reverted: 'hunk' });
    expect(read('twin.txt')).toBe(file('y', 'y'));
  });

  it('keeps a missing final newline right when a hunk touches the end of the file', async () => {
    writeFileSync(join(work, 'e.txt'), 'a\nb');
    await turn({ 'e.txt': 'a\nB\n' });
    expect(await snaps.revert('s1', 'turn:r1', work, 'e.txt', 0)).toEqual({ ok: true, reverted: 'hunk' });
    expect(read('e.txt')).toBe('a\nb');
  });
});
