import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { REVIEW, SHIP_HOST } from '@idx/protocol/config-review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShipRunner, type RunOpts } from './git-run.js';
import { GitService } from './git-service.js';
import { makeShipEnv, type ShipEnv } from '../../test/ship-env.js';

/**
 * IDX-1166 lane C: committing from the chat, against a scratch repository whose remote is a LOCAL bare repository. Negatives first: every
 * case that must refuse checks that nothing changed (HEAD, branch, index, files). No real git push, no real gh, no sign-in.
 */

// Each test builds a scratch repository and runs real git: allow for a busy machine.
vi.setConfig({ testTimeout: 60_000 });

let e: ShipEnv;
afterEach(() => { e.cleanup(); });

const head = (): string => e.fx.git(['rev-parse', 'HEAD']).trim();
const branchNow = (): string => e.fx.git(['branch', '--show-current']).trim();
const count = (): number => Number(e.fx.git(['rev-list', '--count', 'HEAD']).trim());
const staged = (): string[] => e.fx.git(['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
const write = (rel: string, text: string): void => { mkdirSync(join(e.fx.repo, rel, '..'), { recursive: true }); writeFileSync(join(e.fx.repo, rel), text); };
const sha7 = (s: string): string => s.slice(0, 7);

/** The state a refused call must leave exactly as it was. */
const snapshot = (): { head: string; branch: string; staged: string[]; status: string; log: number } => ({ head: head(), branch: branchNow(), staged: staged(), status: e.fx.git(['status', '--porcelain=v1']), log: count() });

async function refuses(p: Promise<unknown>, words?: string | RegExp): Promise<string> {
  const err = await p.then(() => null, (x: unknown) => x as { code?: number; message: string });
  expect(err, 'the call must be refused').not.toBeNull();
  if (words !== undefined) expect(err!.message).toMatch(words);
  return err!.message;
}

const FORCED_WORD = '--for' + 'ce';

async function planAndCommit(paths: string[], extra: Partial<Parameters<GitService['commit']>[0]> = {}): Promise<{ sha: string; branch: string }> {
  const plan = await e.git.commitPlan(e.sid);
  return e.git.commit({ sessionId: e.sid, paths, subject: 'Change a', body: '', planToken: plan.token!, ...extra });
}

describe('commit: refusals leave everything as it was', () => {
  it('a forged token, an old token and a call with no plan are refused and nothing runs', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const before = snapshot();
    const callsBefore = e.calls.length;
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '' }), /no plan|Open Commit again/i);
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.token).toMatch(/^[0-9a-f]{32}$/);
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: 'deadbeefdeadbeefdeadbeefdeadbeef' }), /not the one IDX made/);
    const last = plan.token!.slice(-1);
    const flipped = `${plan.token!.slice(0, -1)}${last === '0' ? '1' : '0'}`;
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: flipped }), /not the one IDX made/);
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: '' }), /not the one IDX made/);
    expect(snapshot()).toEqual(before);
    // Nothing the commit would run was run (the plan itself only read).
    const writes = e.calls.slice(callsBefore).filter((c) => c.tool === 'git' && ['add', 'commit', 'switch', 'reset', 'push'].includes(c.args[0]!));
    expect(writes).toEqual([]);
  });

  it('a plan goes stale when the working tree, the index or the branch changes after it was made', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    for (const change of [
      () => write('src/a.txt', 'changed again\n'),
      () => write('src/new-file.txt', 'x\n'),
      () => { e.fx.git(['add', 'src/a.txt']); },
      () => { e.fx.git(['switch', '-q', '-c', 'other']); },
    ]) {
      const plan = await e.git.commitPlan(e.sid);
      change();
      const before = snapshot();
      await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan.token! }), /changed since the plan/);
      expect(snapshot()).toEqual(before);
    }
  });

  it('a plan is good for one commit and for its chat only', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    await e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 'one', body: '', newBranch: 'idx/one', planToken: plan.token! });
    write('src/b.txt', 'changed\n');
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/b.txt'], subject: 'two', body: '', newBranch: 'idx/two', planToken: plan.token! }), /no plan|Open Commit again/i);
  });

  it('a plan expires', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    e.env.tick(31 * 60_000);
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan.token! }), /out of date/);
  });

  it('paths the plan did not list, outside the folder or empty are refused', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    const before = snapshot();
    for (const bad of ['src/b.txt', '../outside.txt', '/etc/passwd', '-a', '.', 'src/a.txt/../b.txt']) {
      await refuses(e.git.commit({ sessionId: e.sid, paths: [bad], subject: 's', body: '', planToken: plan.token! }));
      expect(snapshot()).toEqual(before);
    }
    await refuses(e.git.commit({ sessionId: e.sid, paths: [], subject: 's', body: '', planToken: plan.token! }));
  });

  it('on a protected branch the commit needs confirmProtected; the default branch of the remote counts too', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.branch).toMatchObject({ name: 'main', protected: true });
    const before = snapshot();
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan.token! }), /main is protected/);
    expect(snapshot()).toEqual(before);
    // Another name as the remote's default branch.
    e.fx.git(['branch', 'trunk']);
    e.fx.git(['push', '-q', 'origin', 'trunk']);
    e.fx.git(['fetch', '-q', 'origin']);
    e.fx.git(['remote', 'set-head', 'origin', 'trunk']);
    e.fx.git(['switch', '-q', 'trunk']);
    const plan2 = await e.git.commitPlan(e.sid);
    expect(plan2.branch).toMatchObject({ name: 'trunk', protected: true });
    const before2 = snapshot();
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan2.token! }), /trunk is protected/);
    expect(snapshot()).toEqual(before2);
  });

  it('with confirmProtected a commit on a protected branch goes through', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const r = await planAndCommit(['src/a.txt'], { confirmProtected: true });
    expect(r.branch).toBe('main');
    expect(head()).toBe(r.sha);
  });

  it('a new branch with a protected name, or with a name that smuggles a flag or a command, is refused (and the marker is never made)', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const marker = join(e.fx.scratch, 'pwned');
    const before = snapshot();
    const plan = await e.git.commitPlan(e.sid);
    for (const name of ['main', 'master', 'dev', 'release/1', 'Main', `x;touch ${marker}`, 'x`touch ' + marker + '`', `x$(touch ${marker})`, '-x', FORCED_WORD, 'a\nb', 'a b', "a'b", 'a"b', 'refs/heads/main', '@{u}']) {
      await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: name, planToken: plan.token! }));
      expect(snapshot()).toEqual(before);
    }
    expect(existsSync(marker)).toBe(false);
  });

  it('a protected branch is refused in every permission mode, Bypass included (no mode is an input)', async () => {
    e = await makeShipEnv();
    e.env.deps.db.prepare("UPDATE sessions SET permission_mode = 'bypass' WHERE id = ?").run(e.sid);
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    const before = snapshot();
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan.token! }), /protected/);
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'main', planToken: plan.token! }));
    expect(snapshot()).toEqual(before);
  });

  it('a subject with a line break is refused', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 'a\nb', body: '', newBranch: 'idx/x', planToken: plan.token! }), /one line/);
  });

  it('refuses to switch branches under another chat that is working in the folder', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    e.other.title = 'Refactor the parser';
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.otherWriter).toBe('Refactor the parser');
    const before = snapshot();
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! }), /Refactor the parser is working in this folder/);
    expect(snapshot()).toEqual(before);
  });

  it('with no name and email in git, nothing is committed', async () => {
    e = await makeShipEnv({ identity: false });
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.identity).toBe(false);
    const before = snapshot();
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! }), /no name and email/);
    expect(snapshot()).toEqual(before);
  });

  it('a hook that fails commits nothing, shows its output, and goes back to the branch the owner was on', async () => {
    e = await makeShipEnv();
    const hook = join(e.fx.repo, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint failed: trailing space in a.txt"\nexit 1\n');
    chmodSync(hook, 0o755);
    write('src/a.txt', 'changed \n');
    const before = snapshot();
    const msg = await refuses(planAndCommit(['src/a.txt'], { newBranch: 'idx/hooked' }), /hook stopped the commit/);
    expect(msg).toContain('lint failed: trailing space in a.txt');
    expect(count()).toBe(before.log);
    expect(head()).toBe(before.head);
    expect(branchNow()).toBe('main'); // the new branch was undone with the failed commit
  });

  it('IDX-1411: a commit the guard refused or could not check says so, not "a git hook stopped the commit"', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    e.fx.git(['switch', '-q', '-c', 'idx/x']); // already off the protected branch: the commit itself is what runs
    const plan = await e.git.commitPlan(e.sid);
    e.fx.git(['config', 'filter.pw.clean', 'tr a-z A-Z']);
    const msg = await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan.token! }));
    expect(msg).not.toMatch(/hook stopped/);
    expect(msg).toContain(SHIP_HOST.copy.ownProgram);
  });

  it('IDX-1411: a refused add goes back to the branch the owner was on', async () => {
    e = await makeShipEnv();
    write('src/new.txt', 'brand new\n');
    const plan = await e.git.commitPlan(e.sid);
    const real = e.runner.git.bind(e.runner);
    e.runner.git = (async (cwd: string, args: readonly string[], o?: never) => (args[0] === 'add' ? { code: -3, stdout: '', stderr: SHIP_HOST.copy.ownProgram, missing: false, timedOut: false } : real(cwd, args, o))) as typeof e.runner.git;
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/new.txt'], subject: 's', body: '', newBranch: 'idx/y', planToken: plan.token! }), new RegExp(SHIP_HOST.copy.ownProgram.slice(0, 20)));
    expect(branchNow()).toBe('main');
  });

  it('a detached HEAD: the plain words, nothing changed', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const plan = await e.git.commitPlan(e.sid);
    e.fx.git(['checkout', '-q', '--detach']);
    expect((await e.git.status(e.sid)).branch).toBe('HEAD');
    const before = snapshot();
    await refuses(e.git.commitPlan(e.sid), /detached HEAD/);
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', planToken: plan.token! }));
    expect(snapshot()).toEqual(before);
  });

  it('a folder with merge conflicts: the plain words, nothing changed', async () => {
    e = await makeShipEnv();
    e.fx.git(['switch', '-q', '-c', 'left']);
    write('src/b.txt', 'left\n');
    e.fx.git(['commit', '-qam', 'left']);
    e.fx.git(['switch', '-q', 'main']);
    write('src/b.txt', 'right\n');
    e.fx.git(['commit', '-qam', 'right']);
    try { e.fx.git(['merge', 'left']); } catch { /* the conflict is the point */ }
    expect(e.fx.git(['status', '--porcelain=v1'])).toContain('UU src/b.txt');
    const before = snapshot();
    await refuses(e.git.commitPlan(e.sid), /merge conflicts/);
    expect(snapshot()).toEqual(before);
  });

  it('not a git folder: status says so and a plan is refused', async () => {
    e = await makeShipEnv();
    rmSync(join(e.fx.repo, '.git'), { recursive: true, force: true });
    expect((await e.git.status(e.sid)).repo).toBe(false);
    await refuses(e.git.commitPlan(e.sid), /not a git repository/);
  });
});

describe('commit: secrets', () => {
  const TOKEN = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`;

  it('a ticked .env is a finding: refused without secretsReviewed, with the file named and no value shown', async () => {
    e = await makeShipEnv();
    e.turn(['src/a.txt']);
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.secrets.some((f) => f.path === '.env')).toBe(true);
    const before = snapshot();
    const msg = await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt', '.env'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! }), /possible secret/);
    expect(msg).toContain('.env');
    expect(msg).not.toContain('placeholder-not-a-real-secret');
    expect(snapshot()).toEqual(before);
  });

  it('a token inside a changed file is a finding with file and line, masked', async () => {
    e = await makeShipEnv();
    write('src/a.txt', `one\ntwo\nconst k = "${TOKEN}";\n`);
    const plan = await e.git.commitPlan(e.sid);
    const found = plan.secrets.find((f) => f.path === 'src/a.txt');
    expect(found).toMatchObject({ line: 3, kind: 'GitHub token' });
    expect(found!.match).not.toContain(TOKEN);
    expect(found!.match.startsWith('••••')).toBe(true);
    const before = snapshot();
    const msg = await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! }), /possible secret/);
    expect(msg).toContain('src/a.txt:3');
    expect(msg).not.toContain(TOKEN);
    expect(snapshot()).toEqual(before);
  });

  it('a secret in an untracked new file is found too', async () => {
    e = await makeShipEnv();
    write('src/new.ts', `export const t = "${TOKEN}";\n`);
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.secrets.find((f) => f.path === 'src/new.ts')).toMatchObject({ line: 1 });
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/new.ts'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! }), /possible secret/);
  });

  it('only what is ticked is scanned: the same finding in an unticked file does not block', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'clean change\n');
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.secrets.some((f) => f.path === '.env')).toBe(true);
    const r = await e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! });
    expect(r.branch).toBe('idx/x');
  });

  it('with secretsReviewed (the High hold passed) the commit goes through', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'clean change\n');
    const plan = await e.git.commitPlan(e.sid);
    const r = await e.git.commit({ sessionId: e.sid, paths: ['src/a.txt', '.env'], subject: 's', body: '', newBranch: 'idx/x', secretsReviewed: true, planToken: plan.token! });
    expect(e.fx.git(['show', '--name-only', '--format=', r.sha]).split('\n').filter(Boolean).sort()).toEqual(['.env', 'src/a.txt']);
  });

  it('a file too large to check is a finding, never a silent pass', async () => {
    e = await makeShipEnv();
    write('src/big.txt', 'x'.repeat(1_100_000));
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.secrets.find((f) => f.path === 'src/big.txt')).toMatchObject({ kind: 'Could not be checked' });
    await refuses(e.git.commit({ sessionId: e.sid, paths: ['src/big.txt'], subject: 's', body: '', newBranch: 'idx/x', planToken: plan.token! }), /possible secret/);
  });

  it('when the scan cannot run, the commit is refused with the reason and nothing is committed', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    class NoDiff extends ShipRunner {
      override async git(cwd: string, args: readonly string[], o?: Parameters<ShipRunner['git']>[2]): ReturnType<ShipRunner['git']> {
        if (args[0] === 'diff' && args.includes('-U0')) return { code: 128, stdout: '', stderr: 'boom', missing: false, timedOut: false };
        return super.git(cwd, args, o);
      }
    }
    const broken = new GitService({ db: e.env.deps.db, now: e.env.deps.now, log: () => undefined, host: (e.git as unknown as { d: { host: never } }).d.host, runner: new NoDiff({ env: e.fx.env }), store: e.store, plans: e.plans, env: e.fx.env });
    const plan = await broken.commitPlan(e.sid).then((p) => p, (x: unknown) => x);
    // The plan itself already refuses when the scan cannot run.
    expect(String((plan as Error).message)).toMatch(/check for secrets could not run/);
    const before = snapshot();
    await refuses(broken.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'idx/x', planToken: 'x' }));
    expect(snapshot()).toEqual(before);
  });
});

describe('commit: only the ticked paths', () => {
  it('commits exactly the ticked files and leaves the owner\'s other staged file staged', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed a\n');
    write('src/b.txt', 'changed b\n');
    e.fx.git(['add', 'src/b.txt']); // the owner staged this one himself
    const r = await planAndCommit(['src/a.txt'], { newBranch: 'idx/only-a' });
    expect(e.fx.git(['show', '--name-only', '--format=', r.sha]).trim()).toBe('src/a.txt');
    expect(staged()).toEqual(['src/b.txt']);
    expect(readFileSync(join(e.fx.repo, 'src/b.txt'), 'utf8')).toBe('changed b\n');
    expect(e.fx.git(['status', '--porcelain=v1'])).toContain('?? .env');
    expect(e.fx.git(['status', '--porcelain=v1'])).toContain('?? notes.txt');
  });

  it('the 43-file case: untracked files that are not from the chat are never ticked by default, and the default ticks commit only the chat\'s files', async () => {
    e = await makeShipEnv();
    for (let i = 0; i < 41; i += 1) write(`stuff/file-${i}.txt`, `${i}\n`);
    e.turn(['src/a.txt', 'src/made-here.txt']);
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.files.length).toBe(41 + 2 + 2); // + .env and notes.txt
    const ticked = plan.files.filter((f) => f.fromChat).map((f) => f.path).sort();
    expect(ticked).toEqual(['src/a.txt', 'src/made-here.txt']);
    for (const f of plan.files.filter((x) => x.untracked && !x.fromChat)) expect(f.fromChat).toBe(false);
    expect(plan.files.find((f) => f.path === 'src/made-here.txt')).toMatchObject({ untracked: true, status: 'added', fromChat: true });
    const r = await e.git.commit({ sessionId: e.sid, paths: ticked, subject: 's', body: '', newBranch: 'idx/chat-files', planToken: plan.token! });
    expect(e.fx.git(['show', '--name-only', '--format=', r.sha]).split('\n').filter(Boolean).sort()).toEqual(ticked);
    expect(e.fx.git(['status', '--porcelain=v1', '-uall']).split('\n').filter((l) => l.startsWith('??')).length).toBe(41 + 2);
  });

  it('a deleted file is committed as a deletion', async () => {
    e = await makeShipEnv();
    rmSync(join(e.fx.repo, 'src/b.txt'));
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.files.find((f) => f.path === 'src/b.txt')).toMatchObject({ status: 'deleted' });
    const r = await e.git.commit({ sessionId: e.sid, paths: ['src/b.txt'], subject: 'drop b', body: '', newBranch: 'idx/drop', planToken: plan.token! });
    expect(e.fx.git(['show', '--name-status', '--format=', r.sha]).trim()).toBe('D\tsrc/b.txt');
  });

  it('a subject, body and branch with quotes, ;, backticks, $() and a leading - are stored exactly as typed and run nothing', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const marker = join(e.fx.scratch, 'pwned');
    const subject = `-Fix "quotes"; \`touch ${marker}\` $(touch ${marker}) 'x' \\ & | >`;
    const body = `line one; touch ${marker}\n$(touch ${marker})\n-- not a flag\n`;
    const r = await planAndCommit(['src/a.txt'], { newBranch: 'idx/quoted', subject, body });
    expect(e.fx.git(['log', '-1', '--format=%s', r.sha]).trimEnd()).toBe(subject);
    expect(e.fx.git(['log', '-1', '--format=%b', r.sha]).trimEnd()).toBe(body.trimEnd());
    expect(existsSync(marker)).toBe(false);
  });

  it('a path with characters git would read as a pattern is that one file (literal pathspecs)', async () => {
    e = await makeShipEnv();
    write('src/[id].tsx', 'one\n');
    write('src/other.tsx', 'two\n');
    const plan = await e.git.commitPlan(e.sid);
    const r = await e.git.commit({ sessionId: e.sid, paths: ['src/[id].tsx'], subject: 'literal', body: '', newBranch: 'idx/literal', planToken: plan.token! });
    expect(e.fx.git(['show', '--name-only', '--format=', r.sha]).trim()).toBe('src/[id].tsx');
  });

  it('the drafted message follows the rules: key, chat title, one line per turn, then the file totals', async () => {
    e = await makeShipEnv();
    e.env.deps.db.prepare("UPDATE sessions SET title = 'Add is_sorted helper' WHERE id = ?").run(e.sid);
    e.turn(['src/a.txt'], 'I added the helper. It is tested too.');
    e.turn(['src/b.txt'], 'Then I fixed the second file.');
    const plan = await e.git.commitPlan(e.sid);
    expect(plan.draft.subject).toBe('Add is_sorted helper'); // no key known: none is invented
    expect(plan.draft.body).toBe('I added the helper.\nThen I fixed the second file.\n\nFiles: 2 (+2 −5)');
    e.env.sessions.review.accept({ sessionId: e.sid, path: 'src/a.txt', on: true });
    const accepted = await e.git.commitPlan(e.sid);
    expect(accepted.draft.body).toBe('I added the helper.\nThen I fixed the second file.\n\nFiles: 1 (+1 −3)');
    expect(plan.branch.suggested).toBe('idx/add-is-sorted-helper');
    e.fx.git(['switch', '-q', '-c', 'feat/IDX-12-thing']);
    e.fx.git(['commit', '--allow-empty', '-qm', 'x']);
    const plan2 = await e.git.commitPlan(e.sid);
    expect(plan2.draft.subject).toBe('IDX-12 Add is_sorted helper');
    expect(plan2.branch.suggested).toBe('feat/IDX-12-add-is-sorted-helper');
    // A chat title that already starts with the key (the key may come from the title): it is not written twice.
    e.env.deps.db.prepare("UPDATE sessions SET title = 'IDX-12 Add is_sorted helper' WHERE id = ?").run(e.sid);
    const plan3 = await e.git.commitPlan(e.sid);
    expect(plan3.draft.subject).toBe('IDX-12 Add is_sorted helper');
    expect(plan3.branch.suggested).toBe('feat/IDX-12-add-is-sorted-helper');
  });
});

describe('commit: undo', () => {
  it('undoes the chat\'s own newest commit while it is not pushed, keeping the changes', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const base = head();
    const r = await planAndCommit(['src/a.txt'], { newBranch: 'idx/undo-me' });
    await e.git.undoCommit(e.sid, r.sha.slice(0, 7));
    expect(head()).toBe(base);
    expect(readFileSync(join(e.fx.repo, 'src/a.txt'), 'utf8')).toBe('changed\n');
    expect(e.fx.git(['status', '--porcelain=v1'])).toContain('src/a.txt');
    expect(e.store.get(e.sid)?.commits).toEqual([]);
  });

  it('refuses a commit this chat did not make, one that is not HEAD, one that is pushed, and bad input', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const r = await planAndCommit(['src/a.txt'], { newBranch: 'idx/undo-me' });
    const second = e.fx.git(['rev-parse', 'HEAD~1']).trim();
    await refuses(e.git.undoCommit(e.sid, second), /Only the last commit made from this chat/);
    await refuses(e.git.undoCommit(e.sid, 'not-a-sha'), /Only the last commit made from this chat/);
    await refuses(e.git.undoCommit(e.sid, '--hard'), /Only the last commit made from this chat/);
    // HEAD moved on (the owner committed by hand).
    write('src/b.txt', 'by hand\n');
    e.fx.git(['commit', '-qam', 'by hand']);
    const moved = snapshot();
    await refuses(e.git.undoCommit(e.sid, r.sha), /no longer that commit/);
    expect(snapshot()).toEqual(moved);
  });

  it('refuses after the commit is pushed (by IDX or by hand)', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'changed\n');
    const r = await planAndCommit(['src/a.txt'], { newBranch: 'idx/pushed-by-hand' });
    e.fx.git(['push', '-q', '-u', 'origin', 'idx/pushed-by-hand']); // the owner pushed it himself, in a terminal, to the LOCAL bare remote
    const before = snapshot();
    await refuses(e.git.undoCommit(e.sid, r.sha), /already pushed/);
    expect(snapshot()).toEqual(before);
  });
});

describe('branch rename', () => {
  it('renames before the first push, never a protected branch, never after a push', async () => {
    e = await makeShipEnv();
    await refuses(e.git.renameBranch(e.sid, 'feat/x'), /protected/); // on main
    e.fx.git(['switch', '-q', '-c', 'idx/abc123def456']);
    await refuses(e.git.renameBranch(e.sid, 'main'), /protected/);
    await refuses(e.git.renameBranch(e.sid, 'x;touch /tmp/p'));
    await refuses(e.git.renameBranch(e.sid, '-x'));
    expect(branchNow()).toBe('idx/abc123def456');
    expect(await e.git.renameBranch(e.sid, 'feat/IDX-12-sort')).toEqual({ branch: 'feat/IDX-12-sort' });
    expect(branchNow()).toBe('feat/IDX-12-sort');
    e.fx.git(['push', '-q', '-u', 'origin', 'feat/IDX-12-sort']);
    await refuses(e.git.renameBranch(e.sid, 'feat/IDX-12-other'), /already pushed/);
    expect(branchNow()).toBe('feat/IDX-12-sort');
  });
});

describe('status', () => {
  it('reports branch, protection, dirty count, last commit and what is not pushed', async () => {
    e = await makeShipEnv();
    let s = await e.git.status(e.sid);
    expect(s).toMatchObject({ repo: true, branch: 'main', copy: false, protected: true, defaultBranch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: 2 });
    expect(s.lastCommit).toMatchObject({ subject: 'Second commit', pushed: true });
    e.fx.git(['switch', '-q', '-c', 'idx/abc123def456']);
    write('src/a.txt', 'changed\n');
    e.fx.git(['commit', '-qam', 'local only']);
    s = await e.git.status(e.sid);
    expect(s).toMatchObject({ branch: 'idx/abc123def456', copy: true, protected: false, upstream: null, ahead: 1, dirty: 2 });
    expect(s.lastCommit).toMatchObject({ subject: 'local only', pushed: false });
    expect(sha7(s.lastCommit!.sha)).toBe(sha7(head()));
  });
});

describe('errors carry the RPC code the window expects', () => {
  it('a refusal is a Conflict or InvalidParams, never a crash', async () => {
    e = await makeShipEnv();
    const err = await e.git.commit({ sessionId: e.sid, paths: ['x'], subject: 's', body: '' }).then(() => null, (x: { code: number }) => x);
    expect([RpcErrorCode.Conflict, RpcErrorCode.InvalidParams]).toContain(err!.code);
    expect(REVIEW.copy.sheet.noIdentity).toContain('name and email');
  });
});
