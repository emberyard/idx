import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW } from '@idx/protocol/config-review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApprovalService } from '../approvals/approval-service.js';
import { makeShipEnv, type ShipEnv } from '../../test/ship-env.js';

/**
 * IDX-1166 lane C: opening a pull request, reading its checks, and sending a failure back to the agent. The remote is a LOCAL bare
 * repository and gh is the FAKE in `apps/host/test/fixtures/fake-gh.mjs`; its call log is the evidence of what was (and was not) run. Negatives first.
 */

// Each test builds a scratch repository and runs real git: allow for a busy machine.
vi.setConfig({ testTimeout: 60_000 });

let e: ShipEnv;
afterEach(() => { e.cleanup(); });

const KEY = 'IDX-12';
const write = (rel: string, text: string): void => { mkdirSync(join(e.fx.repo, rel, '..'), { recursive: true }); writeFileSync(join(e.fx.repo, rel), text); };
const remoteBranches = (): string[] => e.fx.git(['branch', '--list'], e.fx.remote).split('\n').map((l) => l.replace(/^[* ]+/, '').trim()).filter(Boolean);
const ghWrites = (): string[][] => e.fx.ghCalls().map((c) => c.argv).filter((a) => (a[0] === 'pr' && a[1] === 'create') || (a[0] === 'run' && a[1] === 'rerun'));
const ghVerbs = (): string[] => e.fx.ghCalls().map((c) => `${c.argv[0]} ${c.argv[1]}`);
const pushes = (): string[][] => e.calls.filter((c) => c.tool === 'git' && c.args[0] === 'push').map((c) => [...c.args]);
const sha = (): string => e.fx.git(['rev-parse', 'HEAD']).trim();

async function refuses(p: Promise<unknown>, words?: string | RegExp): Promise<string> {
  const err = await p.then(() => null, (x: unknown) => x as { message: string });
  expect(err, 'the call must be refused').not.toBeNull();
  if (words !== undefined) expect(err!.message).toMatch(words);
  return err!.message;
}

/** A feature branch with one commit made through the chat's own commit path. */
async function onBranch(name = `feat/${KEY}-sort`, subject = `${KEY} Add helper`): Promise<void> {
  write('src/a.txt', 'changed\n');
  const plan = await e.git.commitPlan(e.sid);
  await e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject, body: '', newBranch: name, planToken: plan.token! });
}

async function open(extra: Partial<Parameters<ShipEnv['pr']['create']>[0]> = {}): Promise<ReturnType<ShipEnv['pr']['create']>> {
  const plan = await e.pr.plan(e.sid);
  return e.pr.create({ sessionId: e.sid, base: plan.base, title: plan.title, body: plan.body, draft: plan.draft, planToken: plan.token!, ...extra });
}

const CHECK = (name: string, workflow: string, bucket: 'pass' | 'fail' | 'pending' | 'cancel' | 'skipping', run: number | null = null): Record<string, unknown> => ({
  name, workflow, state: bucket === 'fail' ? 'FAILURE' : bucket === 'pass' ? 'SUCCESS' : bucket === 'pending' ? 'IN_PROGRESS' : bucket.toUpperCase(),
  bucket, link: run === null ? 'https://example.com/status/1' : `https://github.com/emberyard/ship-fixture/actions/runs/${run}/job/9`, startedAt: '2026-11-11T09:00:00Z', completedAt: bucket === 'pending' ? null : '2026-11-11T09:02:00Z',
});

describe('pr.plan: what the Ship sheet shows, and the plain refusals (nothing is changed)', () => {
  it('shows the remote, visibility, base, commits, title with the key found, body, and a token', async () => {
    e = await makeShipEnv();
    e.env.deps.db.prepare("UPDATE sessions SET title = 'Add is_sorted helper' WHERE id = ?").run(e.sid);
    e.turn(['src/a.txt'], 'I added the helper. More words.');
    await onBranch();
    const p = await e.pr.plan(e.sid);
    expect(p).toMatchObject({ repo: 'emberyard/ship-fixture', visibility: 'private', url: `file://${e.fx.remote}`, base: 'main', head: `feat/${KEY}-sort`, pushed: false, key: KEY, title: `${KEY} Add helper`, draft: false });
    expect(p.bases).toEqual(['main']);
    expect(p.commits).toHaveLength(1);
    expect(p.commits[0]).toMatchObject({ subject: `${KEY} Add helper` });
    expect(p.body.startsWith('What changed\n- I added the helper.')).toBe(true); // IDX-1183: the first line is not the title again
    expect(p.body.split('\n')[0]).not.toBe(p.title);
    expect(p.body).toContain('Files: 1 (+1 −3)');
    expect(p.body).toContain('- src/a.txt +1 −3');
    expect(p.body).toContain('No check ran in the chat');
    expect(p.token).toMatch(/^[0-9a-f]{32}$/);
    // Reading only: gh was asked about the repository, nothing was pushed or created.
    expect(ghWrites()).toEqual([]);
    expect(pushes()).toEqual([]);
  });

  it('the title is the last commit subject; a ticket key is added only when one is known, never invented', async () => {
    e = await makeShipEnv();
    await onBranch('idx/abc123def456', 'Add helper');
    const p = await e.pr.plan(e.sid);
    expect(p.key).toBeNull();
    expect(p.title).toBe('Add helper');
  });

  it('the base is the remote branch this one was cut from (here dev, while the default branch is main), and the bases list still offers main', async () => {
    e = await makeShipEnv();
    // The repository merges into `dev`: dev is ahead of main on the remote, and the chat's branch was cut from dev.
    e.fx.git(['switch', '-q', '-c', 'dev']);
    e.fx.git(['-c', 'user.name=Ship Fixture', '-c', 'user.email=ship@example.com', 'commit', '-q', '--allow-empty', '-m', 'Work on dev']);
    e.fx.git(['push', '-q', '-u', 'origin', 'dev']);
    await onBranch('idx/abc123def456', 'Add helper');
    const p = await e.pr.plan(e.sid);
    expect(p.base).toBe('dev');
    expect(p.bases).toEqual(['main', 'dev']);
    expect(p.commits).toHaveLength(1);
  });

  it('a branch cut from the default branch keeps the default branch as its base', async () => {
    e = await makeShipEnv();
    e.fx.git(['switch', '-q', '-c', 'dev']);
    e.fx.git(['push', '-q', '-u', 'origin', 'dev']); // dev and main are the same commit: a tie goes to the default branch
    await onBranch();
    expect((await e.pr.plan(e.sid)).base).toBe('main');
  });

  it('a gh that is missing, signed out, a remote that is not GitHub, no network: the plain words, nothing changed, and `gh auth` is never run', async () => {
    e = await makeShipEnv();
    await onBranch();
    const before = e.fx.git(['status', '--porcelain=v1']);
    e.fx.gh({ auth: false });
    await refuses(e.pr.plan(e.sid), /^gh is not signed in: run gh auth login in a terminal$/);
    e.fx.gh({ auth: true, noGithub: true });
    await refuses(e.pr.plan(e.sid), /^Only GitHub through gh is supported$/);
    e.fx.gh({ noGithub: false, offline: true });
    await refuses(e.pr.plan(e.sid), /Could not reach the remote/);
    expect(e.fx.ghCalls().every((c) => c.argv[0] !== 'auth')).toBe(true);
    expect(e.fx.git(['status', '--porcelain=v1'])).toBe(before);
    expect(ghWrites()).toEqual([]);
    expect(remoteBranches()).toEqual(['main']);
  });

  it('gh not installed', async () => {
    e = await makeShipEnv({ ghBinary: '/nonexistent/bin/gh' });
    await onBranch();
    await refuses(e.pr.plan(e.sid), /^gh is not installed$/);
  });

  it('no remote, a detached HEAD, and a protected branch are refused in plain words', async () => {
    e = await makeShipEnv();
    await refuses(e.pr.plan(e.sid), /main is protected/);
    await onBranch();
    e.fx.git(['remote', 'remove', 'origin']);
    await refuses(e.pr.plan(e.sid), /no remote called origin/);
    e.fx.git(['remote', 'add', 'origin', `file://${e.fx.remote}`]);
    e.fx.git(['checkout', '-q', '--detach']);
    await refuses(e.pr.plan(e.sid), /not on a branch/);
  });

  it('the base remembered for the project, and "Open as draft", come back next time', async () => {
    e = await makeShipEnv();
    e.fx.git(['branch', 'develop']);
    e.fx.git(['push', '-q', 'origin', 'develop']);
    e.fx.git(['fetch', '-q', 'origin']);
    await onBranch();
    let p = await e.pr.plan(e.sid);
    expect(p.bases).toEqual(['main', 'develop']);
    await e.pr.create({ sessionId: e.sid, base: 'develop', title: p.title, body: p.body, draft: true, planToken: p.token! });
    e.fx.gh({ pr: null });
    write('src/b.txt', 'more\n');
    const cp = await e.git.commitPlan(e.sid);
    await e.git.commit({ sessionId: e.sid, paths: ['src/b.txt'], subject: `${KEY} More`, body: '', confirmProtected: false, planToken: cp.token! });
    p = await e.pr.plan(e.sid);
    expect(p.base).toBe('develop');
    expect(p.draft).toBe(true);
  });
});

describe('pr.create: nothing is pushed and no PR is opened without a matching plan and the confirmations', () => {
  it('a forged, old or missing token is refused: no push, no pr create', async () => {
    e = await makeShipEnv();
    await onBranch();
    const plan = await e.pr.plan(e.sid);
    const base = { sessionId: e.sid, base: 'main', title: plan.title, body: 'b', draft: false };
    await refuses(e.pr.create({ ...base, planToken: 'deadbeefdeadbeefdeadbeefdeadbeef' }), /Something changed\. Open Commit again/);
    await refuses(e.pr.create({ ...base, planToken: '' }), /Something changed\. Open Commit again/);
    const fresh = await e.pr.plan(e.sid);
    await refuses(e.pr.create({ ...base, planToken: plan.token! }), /Something changed\. Open Commit again/); // the first plan was replaced by the second
    expect(fresh.token).not.toBe(plan.token);
    expect(pushes()).toEqual([]);
    expect(ghWrites()).toEqual([]);
    expect(remoteBranches()).toEqual(['main']);
  });

  it('no plan at all is refused', async () => {
    e = await makeShipEnv();
    await onBranch();
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: `${KEY} x`, body: 'b', draft: false }), /no plan/i);
    expect(pushes()).toEqual([]);
  });

  it('a plan goes stale when HEAD or the branch changes after it was made', async () => {
    e = await makeShipEnv();
    await onBranch();
    const plan = await e.pr.plan(e.sid);
    write('src/b.txt', 'one more commit\n');
    e.fx.git(['add', '.']);
    e.fx.git(['commit', '-qm', 'one more']);
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: plan.title, body: 'b', draft: false, planToken: plan.token! }), /changed since the plan/);
    const plan2 = await e.pr.plan(e.sid);
    e.fx.git(['switch', '-q', 'main']);
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: plan2.title, body: 'b', draft: false, planToken: plan2.token! }), /changed since the plan/);
    expect(pushes()).toEqual([]);
    expect(remoteBranches()).toEqual(['main']);
  });

  it('a public repository needs the owner to have passed the High hold (confirmPublic)', async () => {
    e = await makeShipEnv();
    e.fx.gh({ visibility: 'public' });
    await onBranch();
    const plan = await e.pr.plan(e.sid);
    expect(plan.visibility).toBe('public');
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: plan.title, body: 'b', draft: false, planToken: plan.token! }), /public/);
    expect(pushes()).toEqual([]);
    expect(remoteBranches()).toEqual(['main']);
    const pr = await e.pr.create({ sessionId: e.sid, base: 'main', title: plan.title, body: 'b', draft: false, planToken: plan.token!, confirmPublic: true });
    expect(pr.number).toBe(894);
  });

  it('with no ticket key the title must start with one, or the owner chooses to open without; the host never invents one', async () => {
    e = await makeShipEnv();
    await onBranch('idx/abc123def456', 'Add helper');
    const plan = await e.pr.plan(e.sid);
    expect(plan.key).toBeNull();
    const msg = await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: 'Add helper', body: 'b', draft: false, planToken: plan.token! }), /need a key/);
    expect(msg).toBe(REVIEW.copy.ship.keyHint + '. Put it at the start of the title, or choose to open without one.');
    expect(pushes()).toEqual([]);
    expect(remoteBranches()).toEqual(['main']);
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: 'Fixes IDX-12 later', body: 'b', draft: false, planToken: plan.token! }), /need a key/); // a key not at the start does not count
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: 'idx-12 lower case', body: 'b', draft: false, planToken: plan.token! }), /need a key/);
    const ok = await e.pr.create({ sessionId: e.sid, base: 'main', title: 'Add helper', body: 'b', draft: false, planToken: plan.token!, allowNoKey: true });
    expect(ok.number).toBe(894);
    expect(e.fx.ghCalls().find((c) => c.argv[1] === 'create')!.argv).toContain('Add helper');
  });

  it('a title with a line break, or a base that is not a branch name, is refused BEFORE anything is pushed', async () => {
    e = await makeShipEnv();
    await onBranch();
    const plan = await e.pr.plan(e.sid);
    await refuses(e.pr.create({ sessionId: e.sid, base: 'main', title: `${KEY} two\nlines`, body: 'b', draft: false, planToken: plan.token! }), /Not allowed/);
    await refuses(e.pr.create({ sessionId: e.sid, base: '--web', title: plan.title, body: 'b', draft: false, planToken: plan.token! }), /Not allowed/);
    await refuses(e.pr.create({ sessionId: e.sid, base: 'a b;c', title: plan.title, body: 'b', draft: false, planToken: plan.token! }), /Not allowed/);
    await refuses(e.pr.create({ sessionId: e.sid, base: `feat/${KEY}-sort`, title: plan.title, body: 'b', draft: false, planToken: plan.token! }));
    expect(pushes()).toEqual([]);
    expect(ghWrites()).toEqual([]);
    expect(remoteBranches()).toEqual(['main']);
  });

  it('when the remote has newer commits the push is rejected, in the spec\'s words, and no PR is opened', async () => {
    e = await makeShipEnv();
    await onBranch();
    // Someone else pushed the same branch name with other history (to the LOCAL bare remote).
    const other = join(e.fx.scratch, 'other');
    e.fx.git(['clone', '-q', `file://${e.fx.remote}`, other], e.fx.scratch);
    e.fx.git(['config', 'user.name', 'Other'], other);
    e.fx.git(['config', 'user.email', 'other@example.com'], other);
    e.fx.git(['switch', '-q', '-c', `feat/${KEY}-sort`], other);
    writeFileSync(join(other, 'theirs.txt'), 'theirs\n');
    e.fx.git(['add', '.'], other);
    e.fx.git(['commit', '-qm', 'theirs'], other);
    e.fx.git(['push', '-q', 'origin', `feat/${KEY}-sort`], other);
    const msg = await refuses(open());
    expect(msg).toBe(REVIEW.copy.ship.rejected);
    expect(ghWrites()).toEqual([]);
    expect(pushes().every((a) => a.join(' ') === `push -u origin feat/${KEY}-sort`)).toBe(true);
  });

  it('a failing gh create tells the owner and leaves the pushed branch (the next plan says it is pushed)', async () => {
    e = await makeShipEnv();
    await onBranch();
    e.fx.gh({ createFails: 'GraphQL: Resource not accessible by integration (createPullRequest)' });
    await refuses(open(), /Resource not accessible/);
    expect(remoteBranches()).toContain(`feat/${KEY}-sort`);
    expect((await e.pr.plan(e.sid)).pushed).toBe(true);
  });
});

describe('pr.create: the two exact commands, and what is recorded', () => {
  it('pushes once with the one allowed shape and opens one PR; gh is asked read-only things otherwise; never auth', async () => {
    e = await makeShipEnv();
    await onBranch();
    const info = await open();
    expect(info).toMatchObject({ number: 894, state: 'OPEN', checks: 'none', draft: false });
    expect(pushes()).toEqual([['push', '-u', 'origin', `feat/${KEY}-sort`]]);
    expect(remoteBranches()).toContain(`feat/${KEY}-sort`);
    const created = e.fx.ghCalls().filter((c) => c.argv[0] === 'pr' && c.argv[1] === 'create');
    expect(created).toHaveLength(1);
    expect(created[0]!.argv).toEqual(['pr', 'create', '--base', 'main', '--head', `feat/${KEY}-sort`, '--title', `${KEY} Add helper`, '--body-file', '-']);
    expect(created[0]!.stdin).toContain('What changed');
    expect(e.fx.ghCalls().every((c) => c.argv[0] !== 'auth')).toBe(true);
    expect(new Set(ghVerbs())).toEqual(new Set(['repo view', 'pr view', 'pr create']));
    expect(e.prEvents.at(-1)).toMatchObject({ sessionId: e.sid, pr: { number: 894 }, checks: [] });
    expect(e.store.get(e.sid)).toMatchObject({ prNumber: 894, base: 'main', branch: `feat/${KEY}-sort`, fixSends: 0 });
    expect(e.pr.polling()).toEqual([e.sid]);
  });

  it('a draft goes with --draft', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open({ draft: true });
    expect(e.fx.ghCalls().find((c) => c.argv[1] === 'create')!.argv.at(-1)).toBe('--draft');
  });

  it('a title and body with quotes, ;, backticks, $() and a leading - travel as one argument and on stdin: no flag, no command', async () => {
    e = await makeShipEnv();
    await onBranch();
    const marker = join(e.fx.scratch, 'pwned');
    const title = `${KEY} "quoted"; \`touch ${marker}\` $(touch ${marker}) -rf --web --fill`;
    const body = `body; touch ${marker}\n$(touch ${marker})\n\`id\`\n--draft\n`;
    await open({ title, body });
    const call = e.fx.ghCalls().find((c) => c.argv[1] === 'create')!;
    expect(call.argv).toEqual(['pr', 'create', '--base', 'main', '--head', `feat/${KEY}-sort`, '--title', title, '--body-file', '-']);
    expect(call.stdin).toBe(body);
    expect(existsSync(marker)).toBe(false);
  });

  it('a second press on a branch that already has an open PR only pushes the new commit; it does not open another', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    write('src/b.txt', 'a fix\n');
    e.fx.git(['add', '.']);
    e.fx.git(['commit', '-qm', `${KEY} A fix`]);
    const info = await open();
    expect(info.number).toBe(894);
    expect(e.fx.ghCalls().filter((c) => c.argv[1] === 'create')).toHaveLength(1);
    expect(pushes()).toHaveLength(2);
    expect(e.fx.git(['rev-parse', `feat/${KEY}-sort`], e.fx.remote).trim()).toBe(sha());
  });
});

describe('checks: polling reads only, with the spec\'s interval and stop rules', () => {
  const ghPoll = (from: number): string[] => e.fx.ghCalls().slice(from).map((c) => `${c.argv[0]} ${c.argv[1]}`);

  it('polls `pr view` and `pr checks` only; every 10 s while a check is pending and the chat is visible, 3 min when it is not', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pending', 777), CHECK('lint', 'lint', 'pass', 778)] });
    e.focused.add(e.sid);
    let from = e.fx.ghCalls().length;
    e.env.tick(9_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from); // not due yet
    e.env.tick(2_000);
    await e.pr.tick();
    expect(ghPoll(from)).toEqual(['pr view', 'pr checks']);
    expect(e.prEvents.at(-1)).toMatchObject({ pr: { checks: 'pending' } });
    expect((e.prEvents.at(-1)!.checks as unknown[]).length).toBe(2);
    // Visible and still pending: due again 10 s later.
    from = e.fx.ghCalls().length;
    e.env.tick(9_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from);
    e.env.tick(2_000);
    await e.pr.tick();
    expect(ghPoll(from)).toEqual(['pr view', 'pr checks']);
    // The chat is no longer visible: 3 min.
    e.focused.clear();
    from = e.fx.ghCalls().length;
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from + 2); // that one was already scheduled as visible
    from = e.fx.ghCalls().length;
    e.env.tick(90_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from);
    e.env.tick(91_000);
    await e.pr.tick();
    expect(ghPoll(from)).toEqual(['pr view', 'pr checks']);
    // Only read commands, across the whole run.
    expect(new Set(ghVerbs())).toEqual(new Set(['repo view', 'pr view', 'pr create', 'pr checks']));
    expect(ghWrites().filter((a) => a[1] !== 'create')).toEqual([]);
  });

  it('only the one visible chat keeps the fast rate when several chats report visible', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    const projectId = e.env.sessions.get(e.sid).projectId;
    const other = await e.env.sessions.create({ projectId, kind: 'claude' });
    const now = e.env.deps.now();
    // The same open pull request, watched from two chats that both report visible.
    e.pr.track(e.sid, 894, now);
    e.pr.track(other.id, 894, now);
    e.focused.add(e.sid);
    e.focused.add(other.id);
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pending', 777)] });
    const reads = (): number => e.fx.ghCalls().filter((c) => c.argv[0] === 'pr' && (c.argv[1] === 'view' || c.argv[1] === 'checks')).length;
    e.env.tick(REVIEW.checks.pollMs + 1_000);
    await e.pr.tick(); // one first look for each chat
    const afterFirst = reads();
    e.env.tick(REVIEW.checks.pollMs + 1_000);
    await e.pr.tick();
    expect(reads() - afterFirst).toBe(2); // only one chat, pr view + pr checks
    const mid = reads();
    e.env.tick(REVIEW.checks.idlePollMs - REVIEW.checks.pollMs - 2_000);
    await e.pr.tick();
    // The other chat is not due yet. The fast chat has been due again, so exactly one more pair.
    expect(reads() - mid).toBe(2);
  });

  it('resets the fix count when every check passed', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.store.set(e.sid, { fixSends: 2 });
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pass', 777)] });
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.prEvents.at(-1)).toMatchObject({ pr: { checks: 'passing' } });
    expect(e.store.get(e.sid)!.fixSends).toBe(0);
  });

  it('keeps watching, at the slow rate, after every check passed: a check that fails later is seen; only read commands run', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pass', 777)] });
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.prEvents.at(-1)).toMatchObject({ pr: { checks: 'passing' } });
    expect(e.pr.polling()).toEqual([e.sid]);
    // Not before the slow interval (90 s)...
    const from = e.fx.ghCalls().length;
    e.env.tick(60_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from);
    // ...then it looks again and sees the late failure.
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'fail', 777)] });
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.prEvents.at(-1)).toMatchObject({ pr: { checks: 'failing' } });
    expect(new Set(ghVerbs())).toEqual(new Set(['repo view', 'pr view', 'pr create', 'pr checks']));
    expect(ghWrites().filter((a) => a[1] !== 'create')).toEqual([]);
    // The stop limits still apply: merged ends it.
    e.fx.gh({ pr: { ...(JSON.parse(readFileSync(e.fx.statePath, 'utf8')).pr as object), state: 'MERGED' } });
    e.env.tick(91_000);
    await e.pr.tick();
    expect(e.pr.polling()).toEqual([]);
  });

  it.each(['MERGED', 'CLOSED'] as const)('stops when the PR is %s', async (state) => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    const prState = JSON.parse(readFileSync(e.fx.statePath, 'utf8')).pr;
    e.fx.gh({ pr: { ...prState, state }, checks: [CHECK('typecheck', 'build', 'pending', 777)] });
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.prEvents.at(-1)).toMatchObject({ pr: { state } });
    expect(e.pr.polling()).toEqual([]);
  });

  it('stops when the chat is closed (archived)', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pending', 777)] });
    await e.env.sessions.archive(e.sid);
    const from = e.fx.ghCalls().length;
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.pr.polling()).toEqual([]);
    expect(e.fx.ghCalls().length).toBe(from); // it did not even ask
  });

  it('stops 6 hours after the last push', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pending', 777)] });
    e.env.tick(6 * 60 * 60_000 + 1_000);
    const from = e.fx.ghCalls().length;
    await e.pr.tick();
    expect(e.pr.polling()).toEqual([]);
    expect(e.fx.ghCalls().length).toBe(from);
  });

  it('backs off when gh fails, and stops after 3 failures in a row with "Checks unavailable: <reason>"', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ offline: true });
    e.env.tick(31_000);
    await e.pr.tick(); // failure 1: next in 180 s
    let from = e.fx.ghCalls().length;
    e.env.tick(90_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from); // backing off
    e.env.tick(91_000);
    await e.pr.tick(); // failure 2: next in 360 s
    from = e.fx.ghCalls().length;
    e.env.tick(300_000);
    await e.pr.tick();
    expect(e.fx.ghCalls().length).toBe(from);
    e.env.tick(61_000);
    await e.pr.tick(); // failure 3
    expect(e.pr.polling()).toEqual([]);
    expect(e.prEvents.at(-1)!.unavailable).toBe('Checks unavailable: Could not reach the remote. Check the network, then try again.');
  });

  it('gh signed out while polling is reported the same way and never signs in', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ auth: false });
    for (let i = 0; i < 3; i += 1) { e.env.tick(10 * 60_000); await e.pr.tick(); }
    expect(e.prEvents.at(-1)!.unavailable).toBe('Checks unavailable: gh is not signed in: run gh auth login in a terminal');
    expect(e.fx.ghCalls().every((c) => c.argv[0] !== 'auth')).toBe(true);
  });

  it('at most 20 PRs are polled at once: the one pushed longest ago is dropped first', () => {
    // No session is needed to hold the list; each is dropped as soon as it is polled and its chat is gone.
    return makeShipEnv().then((env) => {
      e = env;
      for (let i = 1; i <= 21; i += 1) e.pr.track(`chat-${i}`, i, 1_000 + i);
      expect(e.pr.polling()).toHaveLength(20);
      expect(e.pr.polling()).not.toContain('chat-1');
      expect(e.pr.polling()).toContain('chat-21');
    });
  });

  it('tells the owner once per head commit that checks are failing', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.focused.add(e.sid);
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'fail', 777), CHECK('lint', 'lint', 'pending', 778)] });
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.notifies).toEqual([]); // one is still running
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'fail', 777), CHECK('lint', 'lint', 'fail', 778)] });
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.notifies).toEqual([{ sessionId: e.sid, number: 894, failing: 2, sha: sha() }]);
    e.pr.track(e.sid, 894, e.env.deps.now());
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.notifies).toHaveLength(1);
  });

  it('pr.checks answers from the last poll and never starts a write', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'fail', 777)] });
    e.env.tick(31_000);
    await e.pr.tick();
    const r = await e.pr.checks(e.sid);
    expect(r).toMatchObject({ pr: { number: 894, checks: 'failing' } });
    expect(r!.checks[0]).toMatchObject({ name: 'typecheck', workflow: 'build', bucket: 'fail' });
    expect(ghWrites().filter((a) => a[1] !== 'create')).toEqual([]);
  });
});

describe('failure report, send, re-run and the hold', () => {
  const FAILING = (): Record<string, unknown>[] => [CHECK('typecheck', 'build', 'fail', 777), CHECK('lint', 'lint', 'fail', null), CHECK('test', 'test', 'pass', 779)];

  async function failing(): Promise<void> {
    await onBranch();
    await open();
    e.fx.gh({ checks: FAILING(), logs: { 777: Array.from({ length: 300 }, (_, i) => `build\ttypecheck\tline ${i + 1}`).join('\n') } });
  }

  it('builds exactly what the agent is told: the PR, the failed checks, the last 120 lines of the log, the instruction not to push', async () => {
    e = await makeShipEnv();
    await failing();
    const r = await e.pr.failureReport(e.sid);
    expect(r.failing).toBe(2);
    const lines = r.text.split('\n');
    expect(lines[0]).toBe(`The pull request checks failed. PR #894 "${KEY} Add helper", branch feat/${KEY}-sort, commit ${sha().slice(0, 7)}.`);
    expect(r.text).toContain('Failed checks (2 of 3):');
    expect(r.text).toContain('1. build / typecheck: failure. https://github.com/emberyard/ship-fixture/actions/runs/777/job/9\n   Last lines of the log:\n   build\ttypecheck\tline 181\n');
    expect(r.text).toContain('   build\ttypecheck\tline 300\n2. lint: failure. https://example.com/status/1');
    expect(r.text).not.toContain('line 180\n');
    expect(r.text.endsWith('Fix the cause on this branch and run the same check locally if you can. Do not push and do not change the pull request: stop when the fix is ready and say what you changed. The owner will review and push.')).toBe(true);
    expect(ghVerbs()).toContain('run view');
    // a check that is not from GitHub Actions gets its name and link only
    expect(r.text).not.toMatch(/2\. lint: failure\. https:\/\/example\.com\/status\/1\n {3}Last lines/);
  });

  it('caps the log text across checks at 6,000 characters (the tail is kept)', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    const long = (tag: string): string => Array.from({ length: 120 }, (_, i) => `${tag} ${'x'.repeat(80)} ${i}`).join('\n');
    e.fx.gh({ checks: [CHECK('a', 'w1', 'fail', 1), CHECK('b', 'w2', 'fail', 2), CHECK('c', 'w3', 'fail', 3)], logs: { 1: long('A'), 2: long('B'), 3: long('C') } });
    const r = await e.pr.failureReport(e.sid);
    const logLines = r.text.split('\n').filter((l) => l.startsWith('   ') && !l.startsWith('   Last lines')).map((l) => l.slice(3));
    expect(logLines.join('\n').length).toBeLessThanOrEqual(6000 + 3 * 2);
    expect(r.text).toContain('119'); // the end of the first log survived
  });

  it('is empty when nothing is failing', async () => {
    e = await makeShipEnv();
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pass', 777)] });
    expect(await e.pr.failureReport(e.sid)).toEqual({ text: '', failing: 0 });
    await refuses(e.pr.sendFailure(e.sid, false), /No checks are failing/);
    expect(e.sent).toEqual([]);
    expect(e.store.get(e.sid)!.shipHold).toBe(false);
  });

  it('sends the report as one queued message, sets the hold and counts the send; nothing is sent by itself', async () => {
    e = await makeShipEnv();
    await failing();
    // A whole run of polling, with checks failing, sends nothing.
    e.env.tick(31_000);
    await e.pr.tick();
    expect(e.sent).toEqual([]);
    expect(e.store.get(e.sid)).toMatchObject({ shipHold: false, fixSends: 0 });
    const r = await e.pr.sendFailure(e.sid, false);
    expect(r.messageId).toBe('m-1');
    expect(e.sent).toHaveLength(1);
    expect(e.sent[0]).toMatchObject({ delivery: 'queue' });
    expect(e.sent[0]!.text).toBe((await e.pr.failureReport(e.sid)).text);
    expect(e.store.get(e.sid)).toMatchObject({ shipHold: true, fixSends: 1 });
    expect(e.store.get(e.sid)!.fixSentAt).not.toBeNull();
  });

  it('IDX-1183 UX-48: review comments given with the send ride in the same one message, after the failure report', async () => {
    e = await makeShipEnv();
    await failing();
    await e.pr.sendFailure(e.sid, false, 'Review comments:\n- src/a.ts:3 rename this');
    expect(e.sent).toHaveLength(1);
    const report = (await e.pr.failureReport(e.sid)).text;
    expect(e.sent[0]!.text).toBe(`${report}\n\nReview comments:\n- src/a.ts:3 rename this`);
  });

  it('the 3rd send for the same PR needs the owner\'s confirmation; a refused 3rd sends nothing and changes nothing', async () => {
    e = await makeShipEnv();
    await failing();
    await e.pr.sendFailure(e.sid, false);
    await e.pr.sendFailure(e.sid, false);
    expect(e.sent).toHaveLength(2);
    const msg = await refuses(e.pr.sendFailure(e.sid, false), /tried 2 times/);
    expect(msg).toBe(REVIEW.copy.thirdSend(2)); // sends already made; this would be the 3rd
    expect(e.sent).toHaveLength(2);
    expect(e.store.get(e.sid)!.fixSends).toBe(2);
    await e.pr.sendFailure(e.sid, true);
    expect(e.sent).toHaveLength(3);
    expect(e.store.get(e.sid)!.fixSends).toBe(3);
    await refuses(e.pr.sendFailure(e.sid, false), /tried 3 times/);
  });

  it('a send that fails restores the hold and the count', async () => {
    e = await makeShipEnv();
    await failing();
    e.sent.length = 0;
    const host = (e.pr as unknown as { d: { host: { send: unknown } } }).d.host;
    const original = host.send;
    host.send = async () => { throw new Error('the chat is gone'); };
    await refuses(e.pr.sendFailure(e.sid, false), /the chat is gone/);
    host.send = original;
    expect(e.store.get(e.sid)).toMatchObject({ shipHold: false, fixSends: 0 });
  });

  it('re-runs each failed run once, on a press only; never on a timer; refuses when there is nothing to re-run', async () => {
    e = await makeShipEnv();
    await failing();
    for (let i = 0; i < 4; i += 1) { e.env.tick(31_000); await e.pr.tick(); }
    expect(ghWrites().filter((a) => a[1] === 'rerun')).toEqual([]);
    await e.pr.rerunFailed(e.sid);
    expect(ghWrites().filter((a) => a[1] === 'rerun')).toEqual([['run', 'rerun', '777', '--failed']]);
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'pass', 777)] });
    await refuses(e.pr.rerunFailed(e.sid), /No failed check/);
    expect(ghWrites().filter((a) => a[1] === 'rerun')).toHaveLength(1);
  });
});

describe('the ship hold: the agent\'s own push is held in every mode, and released exactly when the spec says', () => {
  const approvalsFor = (mode: string): ApprovalService => new ApprovalService({
    now: e.env.deps.now, log: () => undefined, settings: { get: () => ({ sandboxCleanupDays: 0 }) }, home: '/home/x', file: null,
    session: () => ({ cwd: e.fx.repo, mode, projectId: 'p' }), allow: () => Promise.resolve(), shipHeld: (id) => e.store.held(id),
  });
  const ask = (a: ApprovalService, command: string): ReturnType<ApprovalService['bypassAllows']> => a.bypassAllows(e.sid, { id: `perm-${Math.random()}`, tool: 'Bash', input: { command } });

  async function inFixTurn(): Promise<void> {
    await onBranch();
    await open();
    e.fx.gh({ checks: [CHECK('typecheck', 'build', 'fail', 777)], logs: { 777: 'boom' } });
    await e.pr.sendFailure(e.sid, false);
  }

  it('Bypass: a `git push` and `gh pr create|edit|merge|ready` from the agent are held during a fix turn; other commands run; Allow still works', async () => {
    e = await makeShipEnv();
    await inFixTurn();
    const a = approvalsFor('bypass');
    for (const c of ['git push', 'git push origin HEAD', 'git -C . push', 'gh pr create --fill', 'gh pr edit 894 --title x', 'gh pr merge 894', 'gh pr ready 894', 'bash -c "git push"']) expect(ask(a, c), c).toBe(false);
    for (const c of ['git status', 'git commit -m fix', 'pnpm test', 'gh pr view 894', 'git log -1']) expect(ask(a, c), c).not.toBe(false);
    const id = 'perm-held';
    expect(a.bypassAllows(e.sid, { id, tool: 'Bash', input: { command: 'git push' } })).toBe(false);
    expect(a.heldOf(id)).toMatchObject({ reason: 'You asked to review fixes before they are pushed' });
    expect(a.entries().find((x) => x.id === id)).toMatchObject({ outcome: 'held', level: 'serious', ruleId: 'ship.hold', shipHold: true });
  });

  it('the judged modes: the risk shown is High (serious) with the reason', async () => {
    e = await makeShipEnv();
    await inFixTurn();
    const a = approvalsFor('ask');
    expect(a.riskOf(e.sid, { tool: 'Bash', input: { command: 'git push origin x' } })).toEqual({ level: 'serious', reason: 'You asked to review fixes before they are pushed', ruleId: 'ship.hold' });
    expect(a.riskOf(e.sid, { tool: 'Bash', input: { command: 'git status' } })?.level).not.toBe('serious');
    const planned = a.plan(e.sid, { id: 'p1', tool: 'Bash', input: { command: 'git push' } });
    expect(planned).toEqual({});
    expect(a.entries().find((x) => x.id === 'p1')).toMatchObject({ outcome: 'held', level: 'serious' });
  });

  it('with the hold off (or never on) the same push in Bypass is not held (Bypass\'s own held list is unchanged)', async () => {
    e = await makeShipEnv();
    await onBranch();
    const a = approvalsFor('bypass');
    expect(ask(a, 'git push')).not.toBe(false);
  });

  it('stays on when the fix turn ends and when the agent sends again; "Let the agent push" (pr.shipHold off) releases it', async () => {
    e = await makeShipEnv();
    await inFixTurn();
    const a = approvalsFor('bypass');
    e.env.tick(60 * 60_000);
    await e.pr.tick();
    expect(ask(a, 'git push')).toBe(false); // the turn ended long ago: still held
    e.pr.shipHold(e.sid, false);
    expect(e.store.get(e.sid)!.shipHold).toBe(false);
    expect(ask(a, 'git push')).not.toBe(false);
    e.pr.shipHold(e.sid, true);
    expect(ask(a, 'git push')).toBe(false);
  });

  it('the owner pushing from IDX releases it', async () => {
    e = await makeShipEnv();
    await inFixTurn();
    const a = approvalsFor('bypass');
    expect(ask(a, 'git push')).toBe(false);
    write('src/b.txt', 'the fix\n');
    e.fx.git(['add', '.']);
    e.fx.git(['commit', '-qm', `${KEY} The fix`]);
    await open(); // an open PR already exists: only the push runs
    expect(e.store.get(e.sid)!.shipHold).toBe(false);
    expect(ask(a, 'git push')).not.toBe(false);
  });

  it('another chat is not held', async () => {
    e = await makeShipEnv();
    await inFixTurn();
    const a = approvalsFor('bypass');
    expect(a.bypassAllows('some-other-chat', { id: 'x', tool: 'Bash', input: { command: 'git push' } })).not.toBe(false);
  });

  it('a lookup of the hold that fails holds a push rather than letting it through', async () => {
    e = await makeShipEnv();
    const a = new ApprovalService({
      now: e.env.deps.now, log: () => undefined, settings: { get: () => ({ sandboxCleanupDays: 0 }) }, home: '/home/x', file: null,
      session: () => ({ cwd: e.fx.repo, mode: 'bypass', projectId: 'p' }), allow: () => Promise.resolve(), shipHeld: () => { throw new Error('database is closed'); },
    });
    expect(a.bypassAllows(e.sid, { id: 'x1', tool: 'Bash', input: { command: 'git push' } })).toBe(false);
    expect(a.bypassAllows(e.sid, { id: 'x2', tool: 'Bash', input: { command: 'git status' } })).not.toBe(false);
  });

  it('review.get reads the fix count and the hold from the same row', async () => {
    e = await makeShipEnv();
    await inFixTurn();
    expect(e.env.sessions.review.get(e.sid)).toMatchObject({ fixSends: 1, shipHold: true });
  });
});
