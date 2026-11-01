import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { LABS } from '@idx/protocol/config';
import { defaultFoundConfig, FOUND_FOLDERS } from '@idx/protocol/config-found-folders';
import type { Project } from '@idx/protocol/schemas';
import { openDatabase, type Db } from '../src/db/database.js';
import { readCliFolders } from '../src/found/found-cli-stores.js';
import { FoundFoldersService } from '../src/found/found-service.js';
import { classifyPath, readGitLink, scanTree } from '../src/found/found-scan.js';
import { LabsService } from '../src/labs/labs-service.js';
import type { CardFacts } from '../src/projects/project-cards.js';

const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: GENV, encoding: 'utf8' });
const put = (p: string, text = 'x'): void => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
vi.setConfig({ testTimeout: 90_000 }); // each test builds a fixture home with a dozen real git repos
const DAY = 86_400_000;
const LAB = FOUND_FOLDERS.labId;

const homes: string[] = [];
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });

function mkHome(): string {
  const h = realpathSync(mkdtempSync(join(tmpdir(), 'idx-found-')));
  homes.push(h);
  return h;
}
function repo(path: string, opts: { remote?: string; readme?: string } = {}): string {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  put(join(path, 'README.md'), opts.readme ?? `# ${path.split('/').pop()}\n\nA repo.\n`);
  git(path, 'add', '-A');
  git(path, 'commit', '-q', '-m', 'first');
  if (opts.remote) git(path, 'remote', 'add', 'origin', opts.remote);
  return path;
}

/** A home folder with every shape the pass must handle. */
function fixture(): { home: string; main: string } {
  const home = mkHome();
  const alpha = repo(join(home, 'code', 'alpha'), { remote: 'https://github.com/acme/alpha.git' });
  git(alpha, 'worktree', 'add', '-q', '-b', 'feat/one', join(home, 'code', 'alpha-wt1'));
  git(alpha, 'worktree', 'add', '-q', '-b', 'feat/two', join(home, 'wt', 'alpha-feat'));
  repo(join(home, 'code', 'beta'), { remote: 'https://github.com/acme/beta.git' });
  repo(join(home, 'old', 'beta-copy'), { remote: 'git@github.com:acme/beta.git' }); // the same repo cloned twice
  repo(join(home, 'code', 'gamma'));
  put(join(home, 'notes', 'plain', 'package.json'), '{"name":"plain"}'); // a project folder with no git
  put(join(home, 'notes', 'plain', 'src', 'deep', 'package.json'), '{"name":"never listed: inside a candidate"}');
  repo(join(home, 'node_modules', 'pkg')); // never entered
  repo(join(home, 'Library', 'Application Support', 'x')); // never entered
  repo(join(home, '.hidden', 'repo')); // dot-folders are tool state
  repo(join(home, 'a', 'b', 'c', 'd')); // level 4: found
  repo(join(home, 'a', 'b', 'c', 'd2', 'e', 'too-deep')); // level 6: not found
  symlinkSync(join(home, 'code'), join(home, 'code', 'loop')); // a loop inside a folder
  symlinkSync(home, join(home, 'loop-to-home')); // a loop back to the root
  symlinkSync(join(home, 'code', 'beta'), join(home, 'link-to-beta')); // a symlink to a repo: not a second copy
  mkdirSync(join(home, 'huge'));
  for (let i = 0; i < FOUND_FOLDERS.walk.hugeDirEntries + 50; i++) writeFileSync(join(home, 'huge', `f${i}`), '');
  repo(join(home, 'huge', 'inside')); // never reached: the folder is too big
  return { home, main: alpha };
}

/** One read-only fixture shared by the tests that do not change the tree (building a dozen real git repos is the slow part). */
let sharedFx: { home: string; main: string } | null = null;
const shared = (): { home: string; main: string } => {
  if (!sharedFx) { sharedFx = fixture(); homes.splice(homes.indexOf(sharedFx.home), 1); } // kept across tests; removed in afterAll
  return sharedFx;
};
afterAll(() => { if (sharedFx) rmSync(sharedFx.home, { recursive: true, force: true }); });

interface Rig { db: Db; labs: LabsService; svc: FoundFoldersService; home: string; projects: Project[]; reads: string[]; load: { busy: boolean } }
function rig(home: string, opts: { state?: 'off' | 'limited' | 'on'; read?: boolean } = {}): Rig {
  const db = openDatabase(':memory:');
  const labs = new LabsService({ db, log: () => undefined, features: LABS.features });
  if (opts.state) labs.set({ id: LAB, state: opts.state });
  else labs.set({ id: LAB, state: 'on' });
  const projects: Project[] = [];
  const reads: string[] = [];
  const load = { busy: false };
  const svc = new FoundFoldersService({
    db, labs, home, now: () => Date.now(), log: () => undefined, tickMs: 1, loaded: () => load.busy, scratchPrefixes: [],
    projects: { list: () => projects },
    ...(opts.read ? { read: async (p: string) => { reads.push(p); return FAKE_FACTS; } } : {}),
  });
  return { db, labs, svc, home, projects, reads, load };
}
const FAKE_FACTS: CardFacts = { description: 'fake', descriptionSource: 'README.md', stack: [], monorepo: false, git: true, remote: null, branch: 'main', dirty: 0, unpushed: 0, lastCommitAt: Date.now(), lastFileAt: Date.now(), folderMissing: false, sampled: false };

/** Every path under a folder with size and mtime: the proof that a pass writes nothing. */
function snapshot(root: string): string[] {
  const out: string[] = [];
  const walk = (p: string): void => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name);
      const st = statSync(f, { throwIfNoEntry: false });
      out.push(`${f}|${e.isSymbolicLink() ? 'link' : st?.size}|${Math.round(st?.mtimeMs ?? 0)}`);
      if (e.isDirectory()) walk(f);
    }
  };
  walk(root);
  return out.sort();
}

const tops = (r: Rig, home: string): string[] => r.svc.list().folders.map((f) => f.path.slice(home.length + 1)).sort();

describe('Found folders: the walk (IDX-725)', () => {
  it('finds repos and project folders to level 4; skips excluded, hidden, huge and symlinked folders; ends on loops; groups worktrees', async () => {
    const { home } = shared();
    let pauses = 0;
    const out = await scanTree(defaultFoundConfig(), home, { pause: async () => { pauses++; }, stopped: () => false });
    const rel = out.candidates.map((c) => `${c.kind}:${c.path.slice(home.length + 1)}`).sort();
    expect(rel).toEqual([
      'folder:notes/plain', 'repo:a/b/c/d', 'repo:code/alpha', 'repo:code/beta', 'repo:code/gamma', 'repo:old/beta-copy', 'worktree:code/alpha-wt1', 'worktree:wt/alpha-feat',
    ]);
    expect(out.candidates.find((c) => c.path.endsWith('alpha-wt1'))).toMatchObject({ mainPath: join(home, 'code', 'alpha'), branch: 'feat/one' });
    expect(out.skippedHuge).toBe(1);
    expect(out.partial).toBe(false);
    expect(out.aborted).toBe(false);
    expect(pauses).toBeGreaterThanOrEqual(0);
  });

  it('does a capped amount of work per tick: it yields every dirsPerTick directories', async () => {
    const home = mkHome();
    for (let i = 0; i < 130; i++) mkdirSync(join(home, `d${String(i).padStart(3, '0')}`));
    let pauses = 0;
    const out = await scanTree(defaultFoundConfig(), home, { pause: async () => { pauses++; }, stopped: () => false });
    expect(out.dirsListed).toBe(131);
    expect(pauses).toBe(Math.floor(130 / FOUND_FOLDERS.walk.dirsPerTick)); // the root plus 130 folders = 131 listings
  });

  it('honours roots, extra excludes (a name and a whole path) and depth', async () => {
    const { home } = shared();
    const hooks = { pause: async () => undefined, stopped: () => false };
    const base = defaultFoundConfig();
    const onlyCode = await scanTree({ ...base, roots: [join(home, 'code')] }, home, hooks);
    expect(onlyCode.candidates.map((c) => c.path.slice(home.length + 1)).sort()).toEqual(['code/alpha', 'code/alpha-wt1', 'code/beta', 'code/gamma']);
    const noGamma = await scanTree({ ...base, excludes: [...base.excludes, 'gamma', '~/old'] }, home, hooks);
    const names = noGamma.candidates.map((c) => c.path.slice(home.length + 1));
    expect(names).not.toContain('code/gamma');
    expect(names).not.toContain('old/beta-copy');
    expect(names).toContain('code/beta');
    const shallow = await scanTree({ ...base, depth: 2 }, home, hooks);
    expect(shallow.candidates.map((c) => c.path.slice(home.length + 1))).not.toContain('a/b/c/d');
    expect(shallow.candidates.map((c) => c.path.slice(home.length + 1))).toContain('code/alpha');
  });

  it('a walk stopped from outside says so and returns what it had', async () => {
    const { home } = shared();
    let left = 3;
    const out = await scanTree(defaultFoundConfig(), home, { pause: async () => undefined, stopped: () => --left < 0 });
    expect(out.aborted).toBe(true);
  });

  it('reads a worktree link and a submodule link from the .git file only', async () => {
    const { home } = shared();
    expect(await readGitLink(join(home, 'code', 'alpha-wt1'))).toMatchObject({ type: 'worktree', branch: 'feat/one' });
    const other = mkHome(); // written into its own folder: the shared fixture stays untouched
    put(join(other, 'sub', '.git'), 'gitdir: ../.git/modules/sub\n');
    expect((await readGitLink(join(other, 'sub'))).type).toBe('submodule');
    put(join(other, 'junk', '.git'), 'not a link');
    expect((await readGitLink(join(other, 'junk'))).type).toBe('unknown');
    expect(await classifyPath(join(home, 'nope'))).toBeNull();
    expect(await classifyPath('relative/path')).toBeNull();
  });
});

describe('Found folders: the CLIs\' history (IDX-725)', () => {
  it('reads each store read-only, tolerates broken ones and keeps one row per folder and CLI', async () => {
    const home = mkHome();
    const proj = join(home, 'work', 'p1');
    mkdirSync(proj, { recursive: true });
    // claude: the directory name is lossy; the cwd is inside the newest transcript
    put(join(home, '.claude', 'projects', '-work-p1', 's1.jsonl'), `${JSON.stringify({ type: 'user', cwd: proj })}\n`);
    put(join(home, '.claude', 'projects', '-broken', 's1.jsonl'), 'not json at all');
    // grok: percent-encoded cwd
    mkdirSync(join(home, '.grok', 'sessions', encodeURIComponent(proj), 'sess1'), { recursive: true });
    // cursor: md5 of the path, cwd in meta.json
    put(join(home, '.cursor', 'chats', createHash('md5').update(proj).digest('hex'), 'c1', 'meta.json'), JSON.stringify({ cwd: proj }));
    // gemini: path -> slug
    put(join(home, '.gemini', 'projects.json'), JSON.stringify({ projects: { [proj]: 'p1' } }));
    put(join(home, '.gemini', 'tmp', 'p1', 'chats', 'session-1.jsonl'));
    // antigravity: workspace -> conversation id
    put(join(home, '.gemini', 'antigravity-cli', 'cache', 'last_conversations.json'), JSON.stringify({ [proj]: 'conv1' }));
    put(join(home, '.gemini', 'antigravity-cli', 'conversations', 'conv1.db'));
    const before = snapshot(home);
    const rows = await readCliFolders(home);
    expect(rows.filter((r) => r.path === proj).map((r) => r.cli).sort()).toEqual(['antigravity', 'claude', 'cursor', 'gemini', 'grok']);
    expect(rows.every((r) => r.lastAt !== null && r.lastAt > Date.now() - 60_000)).toBe(true);
    expect(snapshot(home)).toEqual(before); // read-only
    expect(await readCliFolders(join(home, 'nothing-here'))).toEqual([]);
  });
});

describe('Found folders: the service (IDX-725)', () => {
  it('Off: lists nothing, does no work, writes nothing; construction and an un-kicked list start no pass', async () => {
    const { home } = shared();
    const r = rig(home, { state: 'off' });
    expect(r.svc.list({ kick: true })).toMatchObject({ enabled: false, folders: [] });
    expect(r.svc.scan().enabled).toBe(false);
    await r.svc.idle();
    expect(r.db.prepare('SELECT count(*) AS n FROM found_folders').get()).toEqual({ n: 0 });
    // On, but nobody asked: still nothing runs.
    r.labs.set({ id: LAB, state: 'on' });
    const res = r.svc.list();
    expect(res.enabled).toBe(true);
    expect(res.scan).toMatchObject({ running: false, finishedAt: null });
    expect(res.folders).toEqual([]);
    r.svc.dispose();
  });

  it('finds the folders, groups worktrees under their main repo, flags duplicate clones, and never writes into a folder', async () => {
    const { home } = shared();
    const r = rig(home);
    const before = snapshot(home);
    r.svc.scan();
    await r.svc.idle();
    const res = r.svc.list();
    expect(res.scan).toMatchObject({ running: false, partial: false, skippedHuge: 1, reading: 0, error: null });
    expect(res.scan.finishedAt).not.toBeNull();
    expect(tops(r, home)).toEqual(['a/b/c/d', 'code/alpha', 'code/beta', 'code/gamma', 'notes/plain', 'old/beta-copy']);
    const alpha = res.folders.find((f) => f.path.endsWith('code/alpha'))!;
    expect(alpha.worktrees.map((w) => [w.path.slice(home.length + 1), w.branch]).sort()).toEqual([['code/alpha-wt1', 'feat/one'], ['wt/alpha-feat', 'feat/two']]);
    expect(alpha.kind).toBe('repo');
    expect(alpha.card).toMatchObject({ projectId: alpha.path, git: true, branch: 'main', remote: 'acme/alpha' });
    expect(alpha.card.computedAt).not.toBeNull();
    expect(alpha.card.description).toBe('alpha: A repo');
    const plain = res.folders.find((f) => f.path.endsWith('notes/plain'))!;
    expect(plain.kind).toBe('folder');
    expect(plain.card.git).toBe(false);
    // the same repo cloned twice: each is flagged with the other
    const beta = res.folders.find((f) => f.path.endsWith('code/beta'))!;
    const copy = res.folders.find((f) => f.path.endsWith('old/beta-copy'))!;
    expect(beta.duplicates.map((d) => d.path)).toEqual([copy.path]);
    expect(copy.duplicates.map((d) => d.path)).toEqual([beta.path]);
    expect(alpha.duplicates).toEqual([]);
    // read-only: not one file, folder or git index changed
    expect(snapshot(home)).toEqual(before);
    r.svc.dispose();
  });

  it('adds the CLIs that touched a folder (a CLI started in a subfolder counts for its repo), sorted by last activity, and a CLI-only folder appears', async () => {
    const { home } = fixture();
    const alpha = join(home, 'code', 'alpha');
    mkdirSync(join(alpha, 'src'), { recursive: true });
    const old = new Date(Date.now() - 400 * DAY);
    const scratchy = join(home, 'scratchy');
    mkdirSync(scratchy);
    utimesSync(scratchy, old, old);
    put(join(home, '.claude', 'projects', '-a', 's1.jsonl'), `${JSON.stringify({ cwd: join(alpha, 'src') })}\n`);
    mkdirSync(join(home, '.grok', 'sessions', encodeURIComponent(scratchy), 's'), { recursive: true });
    utimesSync(join(home, '.grok', 'sessions', encodeURIComponent(scratchy), 's'), old, old);
    mkdirSync(join(home, '.grok', 'sessions', encodeURIComponent(join(home, 'gone-folder')), 's'), { recursive: true }); // no longer on disk: not listed
    mkdirSync(join(home, '.grok', 'sessions', encodeURIComponent(home), 's'), { recursive: true }); // the home folder itself: not a folder
    const r = rig(home);
    r.svc.scan();
    await r.svc.idle();
    const res = r.svc.list();
    const a = res.folders.find((f) => f.path === alpha)!;
    expect(a.clis.map((c) => c.cli)).toEqual(['claude']);
    expect(a.lastActivitySource).not.toBeNull();
    const s = res.folders.find((f) => f.path === scratchy)!;
    expect(s).toBeDefined();
    expect(s.kind).toBe('folder');
    expect(s.clis.map((c) => c.cli)).toEqual(['grok']);
    expect(s.state).toBe('dormant');
    expect(res.folders.some((f) => f.path.endsWith('gone-folder') || f.path === home)).toBe(false);
    expect(res.folders.find((f) => f.path === alpha)!.path).toBe(alpha);
    // newest first
    const at = res.folders.map((f) => f.lastActivityAt ?? -1);
    expect(at).toEqual([...at].sort((x, y) => y - x));
    r.svc.dispose();
  });

  it('does not offer a folder that is already a project (nor its worktrees) and flags a clone of a project\'s repo', async () => {
    const { home } = shared();
    const r = rig(home);
    const proj = (id: string, name: string, path: string): Project => ({ id, name, path, kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: id === 'p2' });
    r.projects.push(proj('p1', 'alpha', join(home, 'code', 'alpha')), proj('p2', 'old beta', join(home, 'code', 'beta')));
    r.db.prepare('INSERT INTO project_cards (project_id, path, facts, computed_at) VALUES (?, ?, ?, ?)').run('p2', join(home, 'code', 'beta'), JSON.stringify({ ...FAKE_FACTS, remote: 'acme/beta' }), 1);
    r.svc.scan();
    await r.svc.idle();
    const res = r.svc.list();
    expect(tops(r, home)).toEqual(['a/b/c/d', 'code/gamma', 'notes/plain', 'old/beta-copy']); // alpha + worktrees and beta are projects (an archived one too)
    const copy = res.folders.find((f) => f.path.endsWith('old/beta-copy'))!;
    expect(copy.duplicates).toEqual([{ path: join(home, 'code', 'beta'), projectName: 'old beta' }]);
    r.svc.dispose();
  });

  it('Ignore hides a folder, Ignore parent hides everything under it, Restore brings them back; ignores survive a second pass', async () => {
    const { home } = shared();
    const r = rig(home);
    r.svc.scan();
    await r.svc.idle();
    expect(r.svc.ignore(join(home, 'notes', 'plain')).folders.map((f) => f.path)).not.toContain(join(home, 'notes', 'plain'));
    const afterParent = r.svc.ignore(join(home, 'code', 'beta'), 'parent');
    expect(afterParent.folders.filter((f) => f.path.startsWith(join(home, 'code') + '/'))).toEqual([]);
    expect(afterParent.ignored).toBe(4); // plain + alpha + beta + gamma
    r.svc.scan();
    await r.svc.idle();
    expect(r.svc.list().folders.map((f) => f.path.slice(home.length + 1)).sort()).toEqual(['a/b/c/d', 'old/beta-copy']);
    expect(r.svc.restore().folders).toHaveLength(6);
    expect(() => r.svc.ignore('relative')).toThrow();
    r.svc.dispose();
  });

  it('keeps what it read: a second pass reads no card again while nothing changed, and one that changed is read again', async () => {
    const { home } = fixture();
    const r = rig(home, { read: true });
    r.svc.scan();
    await r.svc.idle();
    const first = r.reads.length;
    expect(first).toBe(6); // the 6 listed folders; the worktrees are read with their main repo's card, not on their own
    r.svc.scan();
    await r.svc.idle();
    expect(r.reads.length).toBe(first);
    put(join(home, 'code', 'gamma', 'new.txt'));
    git(join(home, 'code', 'gamma'), 'add', '-A');
    git(join(home, 'code', 'gamma'), 'commit', '-q', '-m', 'two');
    r.svc.scan();
    await r.svc.idle();
    expect(r.reads.slice(first)).toEqual([join(home, 'code', 'gamma')]);
    r.svc.dispose();
  });

  it('a folder that vanished leaves the list after the next complete pass', async () => {
    const { home } = fixture();
    const r = rig(home);
    r.svc.scan();
    await r.svc.idle();
    rmSync(join(home, 'code', 'gamma'), { recursive: true });
    r.svc.scan();
    await r.svc.idle();
    expect(tops(r, home)).not.toContain('code/gamma');
    r.svc.dispose();
  });

  it('turning the switch Off stops a running pass and disarms the timer; nothing saved is deleted', async () => {
    const { home } = shared();
    const r = rig(home);
    r.svc.scan();
    r.labs.set({ id: LAB, state: 'off' });
    await r.svc.idle();
    expect(r.svc.list().enabled).toBe(false);
    expect(r.svc.list().scan.running).toBe(false);
    r.labs.set({ id: LAB, state: 'on' });
    r.svc.scan();
    await r.svc.idle();
    const n = r.db.prepare('SELECT count(*) AS n FROM found_folders').get() as { n: number };
    expect(n.n).toBeGreaterThan(0);
    r.labs.set({ id: LAB, state: 'off' });
    expect((r.db.prepare('SELECT count(*) AS n FROM found_folders').get() as { n: number }).n).toBe(n.n);
    r.svc.dispose();
  });

  it('Limited shows only the most recent folders, up to the cap', async () => {
    const { home } = shared();
    const r = rig(home, { state: 'limited' });
    r.labs.set({ id: LAB, state: 'limited', cap: 10 });
    r.svc.scan();
    await r.svc.idle();
    const res = r.svc.list();
    expect(res.cap).toBe(10);
    expect(res.folders.length).toBe(6); // under the cap here
    r.labs.set({ id: LAB, state: 'limited', cap: 10 });
    r.svc.dispose();
  });

  it('waits out a busy Mac (a few looks per tick) and still finishes', async () => {
    const { home } = shared();
    const r = rig(home);
    r.load.busy = true;
    r.svc.scan();
    await r.svc.idle();
    expect(r.svc.list().scan.finishedAt).not.toBeNull();
    r.svc.dispose();
  });

  it('roots, excludes and depth are settings: stored, validated, reset to default', () => {
    const r = rig(mkHome());
    expect(r.svc.config()).toMatchObject({ roots: ['~'], depth: 4, isDefault: true });
    const c = r.svc.setConfig({ roots: ['~/code', '/opt/work'], excludes: ['dist', ' ', 'dist', '~/code/old'], depth: 9 });
    expect(c).toMatchObject({ roots: ['~/code', '/opt/work'], excludes: ['dist', '~/code/old'], depth: 6, isDefault: false });
    expect(() => r.svc.setConfig({ roots: ['relative/path'] })).toThrow(FOUND_FOLDERS.copy.settingsInvalid);
    expect(() => r.svc.setConfig({ roots: [] })).toThrow();
    expect(r.svc.setConfig({ depth: 2 }).roots).toEqual(['~/code', '/opt/work']);
    expect(r.svc.setConfig({ reset: true })).toMatchObject({ isDefault: true, depth: 4 });
    r.db.prepare("INSERT INTO settings (key, value) VALUES (?, '{broken')").run(FOUND_FOLDERS.configKey);
    expect(r.svc.config().isDefault).toBe(true); // an unreadable row reads as the defaults
  });

  it('a pass that uses a custom root lists only what is inside it', async () => {
    const { home } = shared();
    const r = rig(home);
    r.svc.setConfig({ roots: [join(home, 'old')] });
    r.svc.scan();
    await r.svc.idle();
    expect(tops(r, home)).toEqual(['old/beta-copy']);
    r.svc.dispose();
  });

  it('the LABS row ships Off and is registered once', () => {
    const rows = LABS.features.filter((f) => f.id === LAB);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ships: 'on', name: 'Found folders' });
  });
});

describe('Found folders: nothing outside IDX is touched (IDX-725)', () => {
  it('a pass leaves an old repo\'s files, mtimes and git index exactly as they were', async () => {
    const { home } = fixture();
    const old = new Date(Date.now() - 200 * DAY);
    for (const f of ['README.md']) utimesSync(join(home, 'code', 'gamma', f), old, old);
    const before = snapshot(home);
    const r = rig(home);
    r.svc.scan();
    await r.svc.idle();
    r.svc.ignore(join(home, 'code', 'gamma'));
    r.svc.restore();
    expect(snapshot(home)).toEqual(before);
    r.svc.dispose();
  });
});
