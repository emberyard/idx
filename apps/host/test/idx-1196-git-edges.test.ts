import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW } from '@idx/protocol/config-review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';
import { folderRel, GitCore } from '../src/git/git-core.js';
import { GitService } from '../src/git/git-service.js';
import { ShipRunner } from '../src/git/git-run.js';
import type { ShipHost } from '../src/git/ship-host.js';
import { PlanBook } from '../src/git/plan-book.js';
import { ShipStore } from '../src/git/ship-store.js';
import { headBlob, relativeToFolder, repoInfo, statusEntries } from '../src/review/git-read.js';

/**
 * IDX-1196: git edges that the ship suite does not hit. Scratch repos only (`git init` in tmp, no remote, no network).
 * A path with a space or non-ASCII is committed only after the secret check sees git's quoted diff. A locked `.git`
 * or a torn ship record must not look like a clean tree or an undo of the wrong commit.
 */

vi.setConfig({ testTimeout: 30_000 });

const TOKEN = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`;
const POINTERS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CEILING_DIRECTORIES'] as const;

interface Harness {
  root: string;
  repo: string;
  env: TestEnv;
  svc: GitService;
  store: ShipStore;
  core: GitCore;
  /** GitService reads the chat folder from here, so a test can point it at a worktree. */
  cwd: { path: string };
  git(args: string[], cwd?: string): string;
  cleanup(): void;
}

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Edge',
    GIT_AUTHOR_EMAIL: 'edge@example.com',
    GIT_COMMITTER_NAME: 'Edge',
    GIT_COMMITTER_EMAIL: 'edge@example.com',
  };
  for (const k of POINTERS) delete env[k];
  return env;
}

function harness(): Harness {
  const saved: Record<string, string | undefined> = {
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
    GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
  };
  for (const k of POINTERS) saved[k] = process.env[k];
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  for (const k of POINTERS) delete process.env[k];

  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1196-')));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const envBag = gitEnv();
  const run = (args: string[], cwd = repo): string => execFileSync('git', args, { cwd, env: envBag, encoding: 'utf8', maxBuffer: 8_000_000 });
  run(['init', '-q', '-b', 'main']);
  run(['config', 'user.name', 'Edge']);
  run(['config', 'user.email', 'edge@example.com']);
  run(['config', 'commit.gpgsign', 'false']);

  const testEnv = makeTestEnv();
  seedProject(testEnv.deps.db, 'p1', repo);
  testEnv.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES ('s1', 'p1', 'personal', 'claude', 'Edge', 'idle', 1, 1, 1)`).run();
  const cwd = { path: repo };
  const host: ShipHost = {
    session: () => ({ id: 's1', projectId: 'p1', cwd: cwd.path, title: 'Edge', ticket: null, archived: false }),
    chatFiles: () => [],
    accepted: () => [],
    turns: () => [],
    commands: () => [],
    otherWriter: () => null,
    jiraKey: () => null,
    send: async () => ({ messageId: 'm' }),
    visible: () => false,
  };
  const store = new ShipStore(testEnv.deps.db);
  const runner = new ShipRunner({ env: envBag });
  const svc = new GitService({ db: testEnv.deps.db, now: testEnv.deps.now, log: () => undefined, host, runner, store, plans: new PlanBook(testEnv.deps.now), env: envBag });
  return {
    root, repo, env: testEnv, svc, store, core: svc.core, cwd,
    git: run,
    cleanup: () => {
      try {
        for (const [rel, mode] of [['.git', 0o755], ['nested wt/.git', 0o644]] as const) {
          try { chmodSync(join(repo, rel), mode); } catch { /* not created, or already removed */ }
        }
        try { rmSync(root, { recursive: true, force: true }); } catch { /* a locked dir is chmod'd above */ }
        testEnv.cleanup();
      } finally {
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
      }
    },
  };
}

const namesOf = (h: Harness, sha = 'HEAD'): string[] => h.git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', sha]).split('\0').filter(Boolean);
const head = (h: Harness): string => h.git(['rev-parse', 'HEAD']).trim();

async function shipCommit(h: Harness, paths: string[], extra: Partial<Parameters<GitService['commit']>[0]> = {}): Promise<{ sha: string; branch: string }> {
  const plan = await h.svc.commitPlan('s1');
  return h.svc.commit({ sessionId: 's1', paths, subject: 'edge', body: '', planToken: plan.token!, ...extra });
}

describe('IDX-1196 git edges', () => {
  const open: Harness[] = [];
  afterEach(() => { for (const h of open.splice(0)) h.cleanup(); });

  it('a tracked path with a space and a combining character cannot hide a secret, and only that file is committed', async () => {
    const h = harness();
    open.push(h);
    // Written with a combining acute. APFS may store the composed character; git must report that same file, not a quoted escape.
    const typed = 'dir with space/cafe\u0301 notes.txt';
    const sibling = 'dir with space/plain notes.txt';
    mkdirSync(join(h.repo, 'dir with space'), { recursive: true });
    writeFileSync(join(h.repo, typed), 'ok\n');
    writeFileSync(join(h.repo, sibling), 'plain\n');
    h.git(['add', '--', 'dir with space']);
    h.git(['commit', '-q', '-m', 'base']);
    writeFileSync(join(h.repo, typed), `ok\n${TOKEN}\n`);
    writeFileSync(join(h.repo, sibling), 'plain\nmore\n');

    const info = await repoInfo(h.repo);
    expect(info?.top).toBe(realpathSync(h.repo));
    const entries = await statusEntries(info!.top);
    const reported = entries.find((e) => e.path.normalize('NFC') === typed.normalize('NFC'));
    expect(reported).toMatchObject({ kind: 'modified', staged: false });
    const path = reported!.path;
    expect(path.includes(' ')).toBe(true);
    expect(path.normalize('NFD').includes('\u0301')).toBe(true);
    expect(path.includes('"') || path.includes('\\303')).toBe(false);
    expect(folderRel(info!.top, info!.top, path)).toBe(path);
    expect(relativeToFolder(info!.top, info!.top, path)).toBe(path);
    expect(relativeToFolder(info!.top, info!.top, '../outside.txt')).toBeNull();
    const blob = await headBlob(info!.top, path);
    expect(blob).toMatchObject({ mode: REVIEW.host.plainFileMode });
    expect(blob).not.toBe('missing');
    if (blob !== 'missing' && blob !== 'too_large') expect(blob.bytes.toString('utf8')).toBe('ok\n');

    const plan = await h.svc.commitPlan('s1');
    expect(plan.files.map((f) => f.path).sort()).toEqual([path, sibling].sort());
    const found = plan.secrets.find((s) => s.path === path);
    expect(found).toMatchObject({ kind: 'GitHub token', line: 2 });
    expect(found!.match.startsWith('••••')).toBe(true);
    expect(found!.match).not.toContain(TOKEN);
    expect(plan.secrets.some((s) => s.path.startsWith('b/') || s.path.includes('\\303'))).toBe(false);

    const base = head(h);
    const refused = await h.svc.commit({ sessionId: 's1', paths: [path], subject: 'leaks', body: '', planToken: plan.token!, newBranch: 'idx/unicode' }).then(() => null, (e: unknown) => e);
    expect(refused).toMatchObject({ message: expect.stringContaining('possible secret') });
    expect((refused as Error).message).toContain(path);
    expect((refused as Error).message).not.toContain(TOKEN);
    expect(head(h)).toBe(base);
    expect(h.git(['branch', '--list', 'idx/unicode']).trim()).toBe('');

    const landed = await h.svc.commit({ sessionId: 's1', paths: [path], subject: 'reviewed', body: '', planToken: plan.token!, newBranch: 'idx/unicode', secretsReviewed: true });
    expect(namesOf(h, landed.sha)).toEqual([path]);
    expect(h.git(['status', '--porcelain=v1', '-z'])).toContain(sibling);
    expect(h.git(['status', '--porcelain=v1', '-z'])).not.toContain(path);
  });

  it('permission denied on .git or a worktree gitfile is not a clean repository', async () => {
    const h = harness();
    open.push(h);
    writeFileSync(join(h.repo, 'README.md'), 'base\n');
    h.git(['add', 'README.md']);
    h.git(['commit', '-q', '-m', 'base']);
    const base = head(h);
    writeFileSync(join(h.repo, 'dirty.txt'), 'dirty\n');
    const wt = join(h.repo, 'nested wt');
    h.git(['worktree', 'add', '-q', '-b', 'feat/wt', wt]);
    writeFileSync(join(wt, 'wt-only.txt'), 'from worktree\n');

    chmodSync(join(h.repo, '.git'), 0);
    try {
      expect(await repoInfo(h.repo)).toBeNull();
      await expect(statusEntries(h.repo)).rejects.toThrow(/git status failed/);
      await expect(h.core.repo(h.repo)).rejects.toThrow(/not a git repository/i);
      expect(await h.svc.status('s1')).toMatchObject({ repo: false, dirty: 0, ahead: 0, lastCommit: null });
      await expect(h.svc.commitPlan('s1')).rejects.toThrow(/not a git repository/i);
    } finally {
      chmodSync(join(h.repo, '.git'), 0o755);
    }
    expect(head(h)).toBe(base);
    expect(readFileSync(join(h.repo, 'dirty.txt'), 'utf8')).toBe('dirty\n');

    const plan = await h.svc.commitPlan('s1');
    chmodSync(join(h.repo, '.git'), 0);
    try {
      await expect(h.svc.commit({ sessionId: 's1', paths: ['dirty.txt'], subject: 'nope', body: '', planToken: plan.token!, newBranch: 'idx/denied' })).rejects.toThrow(/not a git repository/i);
    } finally {
      chmodSync(join(h.repo, '.git'), 0o755);
    }
    expect(head(h)).toBe(base);
    expect(h.git(['branch', '--list', 'idx/denied']).trim()).toBe('');
    expect(h.store.get('s1')?.commits ?? []).toEqual([]);
    const landed = await h.svc.commit({ sessionId: 's1', paths: ['dirty.txt'], subject: 'kept the plan', body: '', planToken: plan.token!, newBranch: 'idx/denied' });
    expect(landed.branch).toBe('idx/denied');
    expect(namesOf(h)).toEqual(['dirty.txt']);

    chmodSync(join(wt, '.git'), 0);
    try {
      expect(await repoInfo(wt)).toBeNull();
      await expect(statusEntries(wt)).rejects.toThrow(/git status failed/);
      await expect(h.core.repo(wt)).rejects.toThrow(/not a git repository/i);
      h.cwd.path = wt;
      expect(await h.svc.status('s1')).toMatchObject({ repo: false, lastCommit: null });
      h.cwd.path = h.repo;
      const parent = await h.core.repo(h.repo);
      expect(parent.top).toBe(realpathSync(h.repo));
      expect(parent.head).toBe(landed.sha);
    } finally {
      chmodSync(join(wt, '.git'), 0o644);
    }
    const wtInfo = await repoInfo(wt);
    expect(wtInfo?.top).toBe(realpathSync(wt));
    expect(wtInfo?.top).not.toBe(realpathSync(h.repo));
    expect((await statusEntries(wt)).some((e) => e.path === 'wt-only.txt' && e.kind === 'untracked')).toBe(true);
  });

  it('a non-repo directory and a corrupt .git file are not treated as the parent repository', async () => {
    const h = harness();
    open.push(h);
    writeFileSync(join(h.repo, 'README.md'), 'base\n');
    h.git(['add', 'README.md']);
    h.git(['commit', '-q', '-m', 'base']);
    const base = head(h);
    const plain = join(h.root, 'plain dir');
    mkdirSync(plain);
    const bogus = join(h.repo, 'not-a-repo');
    mkdirSync(bogus);
    writeFileSync(join(bogus, '.git'), 'not a gitdir\n');

    expect(await repoInfo(plain)).toBeNull();
    await expect(statusEntries(plain)).rejects.toThrow(/git status failed/);
    h.cwd.path = plain;
    expect(await h.svc.status('s1')).toMatchObject({ repo: false, dirty: 0, lastCommit: null });
    await expect(h.svc.commitPlan('s1')).rejects.toThrow(/not a git repository/i);
    expect(readFileSync(join(h.repo, 'README.md'), 'utf8')).toBe('base\n');

    expect(await repoInfo(bogus)).toBeNull();
    await expect(statusEntries(bogus)).rejects.toThrow(/git status failed/);
    await expect(h.core.repo(bogus)).rejects.toThrow(/not a git repository/i);
    h.cwd.path = bogus;
    expect(await h.svc.status('s1')).toMatchObject({ repo: false, lastCommit: null });
    await expect(h.svc.commitPlan('s1')).rejects.toThrow(/not a git repository/i);
    h.cwd.path = h.repo;
    expect((await h.core.repo(h.repo)).top).toBe(realpathSync(h.repo));
    expect(head(h)).toBe(base);
    expect(h.store.get('s1')).toBeUndefined();
  });

  it('a huge one-line subject is stored whole and status does not drop the sha', async () => {
    const h = harness();
    open.push(h);
    writeFileSync(join(h.repo, 'README.md'), 'base\n');
    h.git(['add', 'README.md']);
    h.git(['commit', '-q', '-m', 'base']);
    writeFileSync(join(h.repo, 'note.txt'), 'body\n');
    const subject = `é`.repeat(100_000);
    expect(subject.includes('\n') || subject.includes('\0')).toBe(false);
    const plan = await h.svc.commitPlan('s1');
    const landed = await h.svc.commit({ sessionId: 's1', paths: ['note.txt'], subject, body: '', planToken: plan.token!, newBranch: 'idx/huge-subject' });
    expect(h.git(['log', '-1', '--format=%s']).trimEnd()).toBe(subject);
    expect(h.git(['log', '-1', '--format=%b']).trim()).toBe('');
    expect(namesOf(h, landed.sha)).toEqual(['note.txt']);
    const status = await h.svc.status('s1');
    expect(status.repo).toBe(true);
    expect(status.lastCommit?.sha).toBe(landed.sha);
    expect(status.lastCommit?.sha).toBe(head(h));
    expect(status.lastCommit?.subject).toBe(subject);
    expect(h.store.get('s1')?.commits).toEqual([landed.sha]);
    expect(h.store.get('s1')?.lastSha).toBe(landed.sha);
  });

  it('torn, duplicate, or out-of-order ship records never rewind the wrong commit', async () => {
    const h = harness();
    open.push(h);
    writeFileSync(join(h.repo, 'README.md'), 'base\n');
    h.git(['add', 'README.md']);
    h.git(['commit', '-q', '-m', 'base']);
    writeFileSync(join(h.repo, 'a.txt'), 'a\n');
    const first = await shipCommit(h, ['a.txt'], { newBranch: 'idx/records' });
    writeFileSync(join(h.repo, 'b.txt'), 'b\n');
    const second = await shipCommit(h, ['b.txt']);
    expect(h.store.get('s1')?.commits).toEqual([first.sha, second.sha]);
    expect(head(h)).toBe(second.sha);
    const count = (): string => h.git(['rev-list', '--count', 'HEAD']).trim();
    expect(count()).toBe('3');

    const writeCommits = (json: string): void => {
      h.env.deps.db.prepare('UPDATE ship_state SET commits_json = ? WHERE session_id = ?').run(json, 's1');
    };

    writeCommits(JSON.stringify([second.sha, first.sha]));
    expect(h.store.get('s1')?.commits).toEqual([second.sha, first.sha]);
    await expect(h.svc.undoCommit('s1', second.sha)).rejects.toThrow(/Only the last commit made from this chat/);
    await expect(h.svc.undoCommit('s1', first.sha)).rejects.toThrow(/There are newer commits/);
    expect(head(h)).toBe(second.sha);
    expect(count()).toBe('3');
    expect(h.store.get('s1')?.commits).toEqual([second.sha, first.sha]);

    writeCommits(JSON.stringify([second.sha, second.sha]));
    await h.svc.undoCommit('s1', second.sha);
    expect(head(h)).toBe(first.sha);
    expect(count()).toBe('2');
    expect(readFileSync(join(h.repo, 'b.txt'), 'utf8')).toBe('b\n');
    expect(h.git(['status', '--porcelain=v1', '-z'])).toContain('b.txt');
    expect(h.store.get('s1')?.commits).toEqual([second.sha]);
    await expect(h.svc.undoCommit('s1', second.sha)).rejects.toThrow(/There are newer commits/);
    expect(head(h)).toBe(first.sha);
    expect(count()).toBe('2');

    const torn = `["${second.sha.slice(0, 20)}`;
    writeCommits(torn);
    expect(h.store.get('s1')?.commits).toEqual([]);
    await expect(h.svc.undoCommit('s1', second.sha)).rejects.toThrow(/Only the last commit made from this chat/);
    await expect(h.svc.undoCommit('s1', second.sha.slice(0, 12))).rejects.toThrow(/Only the last commit made from this chat/);
    expect(head(h)).toBe(first.sha);

    const prefix = second.sha.slice(0, 10);
    writeCommits(JSON.stringify([prefix]));
    expect(h.store.get('s1')?.commits).toEqual([prefix]);
    await expect(h.svc.undoCommit('s1', prefix)).rejects.toThrow(/There are newer commits/);
    await expect(h.svc.undoCommit('s1', second.sha)).rejects.toThrow(/Only the last commit made from this chat/);
    expect(head(h)).toBe(first.sha);
    expect(count()).toBe('2');

    writeCommits(torn);
    h.store.set('s1', { branch: 'idx/records', prNumber: 4, lastChecksJson: '{"pr":{"number":4' });
    expect((h.env.deps.db.prepare('SELECT commits_json FROM ship_state WHERE session_id = ?').get('s1') as { commits_json: string }).commits_json).toBe(torn);
    expect(h.store.withPr().map((r) => r.sessionId)).toEqual(['s1']);
    expect(h.store.get('s1')).toMatchObject({ commits: [], prNumber: 4, lastChecksJson: '{"pr":{"number":4', branch: 'idx/records' });
    expect(head(h)).toBe(first.sha);
  });
});
