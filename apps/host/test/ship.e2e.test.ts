import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { makeShipRepo, type ShipRepo } from './fixtures/ship-repo.mjs';
import { ghBinaryFor } from '../src/git/git-run.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';

/**
 * IDX-1166 lane C: the whole path through a real host (router, start-host wiring, the `pr` event): a chat over the scratch repository
 * (LOCAL bare remote) with the FAKE gh named by IDX_GH_BINARY (honoured only because the host's data folder is a temp folder).
 */

let host: RunningHost | undefined;
let app: RpcClient | undefined;
let dataDir = '';
let fx: ShipRepo;
const saved = process.env.IDX_GH_BINARY;

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-ship-host-'))); fx = makeShipRepo(); process.env.IDX_GH_BINARY = fx.ghBinary; });
afterEach(async () => {
  app?.close?.(); await host?.close(); host = undefined; app = undefined;
  rmSync(dataDir, { recursive: true, force: true }); fx.cleanup();
  if (saved === undefined) delete process.env.IDX_GH_BINARY; else process.env.IDX_GH_BINARY = saved;
});

describe('ghBinaryFor: the fake is honoured only for a scratch data folder', () => {
  it('a real data folder never uses IDX_GH_BINARY', () => {
    expect(ghBinaryFor({ IDX_GH_BINARY: '/tmp/fake-gh' }, '/Users/someone/Library/Application Support/IDX')).toBe(JIRA_LINKS.gh.binary);
    expect(ghBinaryFor({ IDX_GH_BINARY: '/tmp/fake-gh' }, '/nonexistent/idx')).toBe(JIRA_LINKS.gh.binary);
    expect(ghBinaryFor({}, tmpdir())).toBe(JIRA_LINKS.gh.binary);
    expect(ghBinaryFor({ IDX_GH_BINARY: '' }, tmpdir())).toBe(JIRA_LINKS.gh.binary);
  });
  it('a data folder inside the OS temp folder may', () => {
    expect(ghBinaryFor({ IDX_GH_BINARY: '/tmp/fake-gh' }, dataDir)).toBe('/tmp/fake-gh');
  });
});

describe('ship through a real host', { timeout: 60_000 }, () => {
  it('status, plan, commit to a new branch, plan, open the PR: the fake gh and the local remote see exactly that, and a pr event arrives', async () => {
    host = await startHost({ dataDir, port: 0, eagerResume: 0, insecureSecrets: true, log: () => undefined, drivers: { claude: (id) => new FakeDriver(id) } });
    app = createRpcClient(new WebSocket(host.url));
    await app.ready;
    const events: Array<{ sessionId: string; pr: { number: number } | null }> = [];
    app.on('pr', (p) => { events.push(p); });
    const project = await app.call('project.create', { path: fx.repo });
    const chat = await app.call('session.create', { projectId: project.id, kind: 'claude', ownCopy: true });
    // A chat works in its own copy of the project (branch idx/<12>): that is the folder the ship methods act on.
    const status = await app.call('git.status', { sessionId: chat.id });
    // The fixture's unsaved .env and notes.txt come into the copy. They are not committed below.
    expect(status).toMatchObject({ repo: true, copy: true, protected: false, dirty: 2 });
    expect(status.branch).toMatch(/^idx\/[0-9a-f]{12}$/);
    const copy = fx.git(['worktree', 'list', '--porcelain']).split('\n\n').map((b) => b.split('\n')).find((b) => b.some((l) => l === `branch refs/heads/${status.branch}`))![0]!.replace('worktree ', '');
    expect(readFileSync(join(copy, '.env'), 'utf8')).toBe('API_TOKEN=placeholder-not-a-real-secret\n');
    expect(readFileSync(join(copy, 'notes.txt'), 'utf8')).toBe('my own notes\n');
    writeFileSync(join(copy, 'src', 'a.txt'), 'changed\n');

    const plan = await app.call('git.commitPlan', { sessionId: chat.id });
    expect(plan.branch).toMatchObject({ name: status.branch, protected: false });
    expect(plan.files.map((f: { path: string }) => f.path).sort()).toEqual(['.env', 'notes.txt', 'src/a.txt']);
    expect(plan.token).toBeDefined();
    // The method refuses a forged token and a protected branch name.
    await expect(app.call('git.commit', { sessionId: chat.id, paths: ['src/a.txt'], subject: 'IDX-12 Change a', body: '', planToken: 'forged' })).rejects.toThrow(/Something changed\. Open Commit again/);
    await expect(app.call('git.commit', { sessionId: chat.id, paths: ['src/a.txt'], subject: 'IDX-12 Change a', body: '', newBranch: 'main', planToken: plan.token })).rejects.toThrow(/Not allowed/);
    const done = await app.call('git.commit', { sessionId: chat.id, paths: ['src/a.txt'], subject: 'IDX-12 Change a', body: '', planToken: plan.token });
    expect(done.branch).toBe(status.branch);
    expect(fx.git(['log', '-1', '--format=%s', status.branch]).trim()).toBe('IDX-12 Change a');
    const tree = fx.git(['ls-tree', '-r', '--name-only', 'HEAD'], copy);
    expect(tree).toContain('src/a.txt');
    expect(tree).not.toContain('.env');
    expect(tree).not.toContain('notes.txt');
    expect((await app.call('git.status', { sessionId: chat.id })).dirty).toBe(2);
    expect((await app.call('git.status', { sessionId: chat.id })).lastCommit).toMatchObject({ subject: 'IDX-12 Change a', pushed: false });

    const ship = await app.call('pr.plan', { sessionId: chat.id });
    expect(ship).toMatchObject({ repo: 'emberyard/ship-fixture', base: 'main', head: status.branch, pushed: false });
    const pr = await app.call('pr.create', { sessionId: chat.id, base: ship.base, title: ship.title, body: ship.body, draft: false, planToken: ship.token });
    expect(pr).toMatchObject({ number: 894, state: 'OPEN' });
    expect(fx.git(['branch', '--list'], fx.remote)).toContain(status.branch);
    expect(fx.ghCalls().filter((c) => c.argv[1] === 'create')).toHaveLength(1);
    expect(fx.ghCalls().every((c) => c.argv[0] !== 'auth')).toBe(true);
    await expect.poll(() => events.length).toBeGreaterThan(0);
    expect(events.at(-1)).toMatchObject({ sessionId: chat.id, pr: { number: 894 } });
    expect(await app.call('pr.checks', { sessionId: chat.id })).toMatchObject({ pr: { number: 894 } });

    // The guard: sending needs failing checks; the hold is readable through review.get and switched off by pr.shipHold.
    await expect(app.call('pr.sendFailure', { sessionId: chat.id })).rejects.toThrow(/No checks are failing/);
    await app.call('pr.shipHold', { sessionId: chat.id, on: true });
    expect(await app.call('review.get', { sessionId: chat.id })).toMatchObject({ shipHold: true, fixSends: 0 });
    await app.call('pr.shipHold', { sessionId: chat.id, on: false });
    expect(await app.call('review.get', { sessionId: chat.id })).toMatchObject({ shipHold: false });
    await expect(app.call('git.undoCommit', { sessionId: chat.id, sha: done.sha })).rejects.toThrow(/already pushed/);
  });
});
