import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_CARDS, cardState } from '@idx/protocol/config-project-cards';
import { composeCard, cutMiddle, describeNotes, describeReadme, makeGitRunner, readCardFacts, shortRemote, type CardFacts } from '../src/projects/project-cards.js';
import { ProjectCardService } from '../src/projects/project-cards-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

// Git init, commit and push in this file are synchronous fixture setup. A parallel host run spent vitest's whole
// 5s default inside those git calls (the "not pushed" test, --maxWorkers=16). The card's own git timeout stays 4s.
vi.setConfig({ testTimeout: 30_000 });
// The host drops a git call after PROJECT_CARDS.git.timeoutMs so a card never waits. These tests need the real answer.
const read = (dir: string) => readCardFacts(dir, makeGitRunner({ timeoutMs: 20_000 }));

let env: TestEnv;
afterEach(() => env?.cleanup());

const DAY = 86_400_000;
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: GIT_ENV, encoding: 'utf8' });
const write = (path: string, text = 'x'): void => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); };

function folder(name: string): string {
  env ??= makeTestEnv();
  const dir = join(env.root, 'fx', name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('README and notes reading (IDX-706)', () => {
  it('takes the first heading plus the first sentence, without badges, html or markdown', () => {
    const text = '[![CI](https://x/y.svg)](https://x)\n\n<p align="center"><img src="a.png"></p>\n\n# **Acme** Tracker\n\n[![badge](b.svg)](u)\n\nA small [tool](https://x) that tracks `things`. It has more.\n\nSecond paragraph.';
    expect(describeReadme(text)).toBe('Acme Tracker: A small tool that tracks things');
  });
  it('handles front matter, setext headings, a heading with no text under it, and plain text', () => {
    expect(describeReadme('---\ntitle: x\n---\n# Heading only\n\n## Install\n')).toBe('Heading only');
    expect(describeReadme('Plain Title\n===========\n\nDoes a thing.\n')).toBe('Plain Title: Does a thing');
    expect(describeReadme('Just a sentence about the project. And more.')).toBe('Just a sentence about the project.');
    expect(describeReadme('```\ncode only\n```\n')).toBeNull();
    expect(describeReadme('')).toBeNull();
  });
  it('cuts a long line at the limit with an ellipsis', () => {
    const out = describeReadme(`# ${'a'.repeat(300)}`)!;
    expect(out.length).toBe(PROJECT_CARDS.descriptionMaxChars);
    expect(out.endsWith('…')).toBe(true);
  });
  it('reads the first real line of a notes file', () => {
    expect(describeNotes('\n# Project notes\n\ntext')).toBe('Project notes');
  });
  it('shortens remotes and drops credentials', () => {
    expect(shortRemote('git@github.com:emberyard/idx.git')).toBe('emberyard/idx');
    expect(shortRemote('https://user:secret@github.com/emberyard/idx.git')).toBe('emberyard/idx');
    expect(shortRemote('https://gitlab.com/g/p')).toBe('gitlab.com:g/p');
    expect(shortRemote('ssh://git@example.org:2222/a/b.git')).toBe('example.org:a/b');
    expect(shortRemote('')).toBeNull();
    // a long local-path remote keeps its end (the repo name) and loses the middle
    const local = `/Users/someone/${'very-long-folder-name/'.repeat(5)}the-repo-name.git`;
    const short = shortRemote(local)!;
    expect(short.length).toBe(80);
    expect(short.endsWith('the-repo-name.git')).toBe(true);
    expect(short.startsWith('/Users/someone/')).toBe(true);
    expect(short).toContain('…');
  });
});

describe('reading a folder (IDX-706)', () => {
  it('a folder with no git: description, stack, no git facts, activity from a file sample', async () => {
    const dir = folder('nogit');
    write(join(dir, 'README.md'), '# Notes app\n\nKeeps notes.\n');
    write(join(dir, 'package.json'), JSON.stringify({ description: 'ignored: README wins', dependencies: { react: '1' }, devDependencies: { typescript: '5' } }));
    write(join(dir, 'pnpm-lock.yaml'));
    write(join(dir, 'src', 'a.ts'));
    const f = await read(dir);
    expect(f).toMatchObject({ description: 'Notes app: Keeps notes', descriptionSource: 'README.md', git: false, remote: null, branch: null, dirty: null, unpushed: null, monorepo: false, folderMissing: false });
    expect(f.stack).toEqual(['TypeScript', 'React', 'pnpm']);
    expect(f.lastFileAt).toBeGreaterThan(Date.now() - 60_000);
    const card = composeCard({ id: 'p' }, f, { chats: 0, lastChatAt: null }, 1, Date.now());
    expect(card).toMatchObject({ git: false, unsaved: false, state: 'active' });
  });

  it('falls back to the manifest description, then to CLAUDE.md', async () => {
    const a = folder('pkgdesc'); write(join(a, 'package.json'), JSON.stringify({ description: 'From the manifest' }));
    expect(await readCardFacts(a)).toMatchObject({ description: 'From the manifest', descriptionSource: 'package.json', stack: ['JavaScript'] });
    const b = folder('py'); write(join(b, 'pyproject.toml'), '[project]\nname = "x"\ndescription = "A python thing"\n\n[tool.other]\ndescription = "no"\n'); write(join(b, 'uv.lock'));
    expect(await readCardFacts(b)).toMatchObject({ description: 'A python thing', descriptionSource: 'pyproject.toml', stack: ['Python', 'uv'] });
    const c = folder('rs'); write(join(c, 'Cargo.toml'), '[package]\nname = "x"\ndescription = "A crate"\n');
    expect(await readCardFacts(c)).toMatchObject({ description: 'A crate', descriptionSource: 'Cargo.toml', stack: ['Rust'] });
    const d = folder('notes'); write(join(d, 'CLAUDE.md'), '# Agent notes for x\n');
    expect(await readCardFacts(d)).toMatchObject({ description: 'Agent notes for x', descriptionSource: 'CLAUDE.md' });
    const e = folder('none');
    expect(await readCardFacts(e)).toMatchObject({ description: null, descriptionSource: null, stack: [] });
  });

  it('a monorepo is flagged and its apps and packages add to the stack', async () => {
    const dir = folder('mono');
    write(join(dir, 'pnpm-workspace.yaml'), 'packages: ["apps/*"]');
    write(join(dir, 'package.json'), JSON.stringify({ private: true, workspaces: ['apps/*'] }));
    write(join(dir, 'apps', 'web', 'package.json'), JSON.stringify({ dependencies: { next: '1', react: '1' } }));
    write(join(dir, 'apps', 'web', 'tsconfig.json'), '{}');
    write(join(dir, 'packages', 'svc', 'pyproject.toml'), '[project]\nname="s"\n');
    write(join(dir, 'node_modules', 'big', 'package.json'), '{}');
    const f = await read(dir);
    expect(f.monorepo).toBe(true);
    expect(f.stack).toEqual(expect.arrayContaining(['JavaScript', 'TypeScript', 'Next.js', 'React', 'Python']));
    expect(f.stack.length).toBeLessThanOrEqual(8);
  });

  it('a dirty repo: branch, changed + untracked files counted, no remote means unsaved', async () => {
    const dir = folder('dirty');
    git(dir, 'init', '-q', '-b', 'trunk');
    write(join(dir, 'a.txt'), 'one'); write(join(dir, 'README.md'), '# Dirty\n');
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'first');
    write(join(dir, 'a.txt'), 'two'); write(join(dir, 'new.txt'), 'n');
    const f = await read(dir);
    expect(f).toMatchObject({ git: true, branch: 'trunk', remote: null, dirty: 2, unpushed: null });
    expect(f.lastCommitAt).toBeGreaterThan(Date.now() - 120_000);
    const card = composeCard({ id: 'p' }, f, { chats: 2, lastChatAt: null }, 1, Date.now());
    expect(card).toMatchObject({ unsaved: true, unsavedReasons: ['dirty', 'noRemote'], suggestArchive: false, chats: 2, lastActivitySource: expect.stringMatching(/commit|file/) });
  });

  it('a pushed repo is clean; a new local commit is "not pushed"', async () => {
    const dir = folder('pushed'); const bare = folder('pushed-origin.git');
    git(bare, 'init', '-q', '--bare');
    git(dir, 'init', '-q', '-b', 'main'); write(join(dir, 'a.txt')); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'one');
    git(dir, 'remote', 'add', 'origin', bare); git(dir, 'push', '-q', '-u', 'origin', 'main');
    const clean = await read(dir);
    // A local-path remote longer than PROJECT_CARDS.remoteMaxChars loses its middle, so the repo name at the end stays (IDX-1502).
    const shown = cutMiddle(bare, PROJECT_CARDS.remoteMaxChars);
    expect(clean).toMatchObject({ dirty: 0, unpushed: 0, remote: shown });
    expect(composeCard({ id: 'p' }, clean, { chats: 0, lastChatAt: null }, 1, Date.now()).unsaved).toBe(false);
    write(join(dir, 'b.txt')); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'two');
    const ahead = await read(dir);
    expect(ahead).toMatchObject({ dirty: 0, unpushed: 1 });
    expect(composeCard({ id: 'p' }, ahead, { chats: 0, lastChatAt: null }, 1, Date.now())).toMatchObject({ unsaved: true, unsavedReasons: ['unpushed'] });
  });

  it('writes nothing: the git index and the folder are byte-for-byte the same after a read', async () => {
    const dir = folder('readonly');
    git(dir, 'init', '-q', '-b', 'main'); write(join(dir, 'a.txt'), 'same'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'one');
    // A touched file with the same content makes a plain `git status` rewrite the index; the card must not.
    const old = new Date(Date.now() - 7 * DAY); utimesSync(join(dir, 'a.txt'), old, old);
    const index = join(dir, '.git', 'index');
    const before = { bytes: readFileSync(index), mtime: statSync(index).mtimeMs, m: statSync(join(dir, 'a.txt')).mtimeMs };
    await read(dir);
    expect(readFileSync(index).equals(before.bytes)).toBe(true);
    expect(statSync(index).mtimeMs).toBe(before.mtime);
    expect(statSync(join(dir, 'a.txt')).mtimeMs).toBe(before.m);
  });

  it('a missing folder is flagged, not thrown', async () => {
    env ??= makeTestEnv();
    const f = await readCardFacts(join(env.root, 'gone'));
    expect(f.folderMissing).toBe(true);
    expect(composeCard({ id: 'p' }, f, { chats: 1, lastChatAt: 5 }, 1, 10)).toMatchObject({ folderMissing: true, chats: 1 });
  });

  // The product cap is hugeDirEntries (5000). Building two directories of that size is synchronous and blew vitest's 5s
  // default under a parallel host run (runs 1 and 5 of 5, --maxWorkers=16) before the read was timed. The cut is the same
  // at a small cap, so the fixture stays small and the read is still bounded by sample.maxMs.
  it('a huge folder is cut and flagged as sampled, and still answers fast', async () => {
    expect(PROJECT_CARDS.sample.hugeDirEntries).toBe(5_000);
    const cap = 30;
    const dir = folder('huge');
    mkdirSync(join(dir, 'many'));
    for (let i = 0; i < cap + 5; i++) writeFileSync(join(dir, 'many', `f${i}`), '');
    for (let i = 0; i < cap + 5; i++) writeFileSync(join(dir, `t${i}`), '');
    write(join(dir, 'node_modules', 'x', 'y.js'));
    const t0 = Date.now();
    const f = await readCardFacts(dir, undefined, cap);
    expect(f.sampled).toBe(true);
    expect(f.lastFileAt).not.toBeNull();
    expect(Date.now() - t0).toBeLessThan(PROJECT_CARDS.sample.maxMs + 4000);
  });
});

describe('state and archive suggestion (IDX-706)', () => {
  const now = 1_800_000_000_000;
  const clean: CardFacts = { description: null, descriptionSource: null, stack: [], monorepo: false, git: true, remote: 'a/b', branch: 'main', dirty: 0, unpushed: 0, lastCommitAt: null, lastFileAt: null, folderMissing: false, sampled: false };
  const card = (f: CardFacts | null, ago: number | null, chats = 0) => composeCard({ id: 'p' }, f, { chats, lastChatAt: ago === null ? null : now - ago * DAY }, 1, now);

  it('thresholds: under 14 days Active, up to 90 Quiet, beyond Dormant, nothing found Dormant', () => {
    expect(cardState(now - 13 * DAY, now)).toBe('active');
    expect(cardState(now - 14 * DAY, now)).toBe('quiet');
    expect(cardState(now - 89 * DAY, now)).toBe('quiet');
    expect(cardState(now - 90 * DAY, now)).toBe('dormant');
    expect(cardState(null, now)).toBe('dormant');
  });
  it('the newest of chat, commit and file decides, and the card says which', () => {
    const c = composeCard({ id: 'p' }, { ...clean, lastCommitAt: now - 50 * DAY, lastFileAt: now - 20 * DAY }, { chats: 1, lastChatAt: now - 100 * DAY }, 1, now);
    expect(c).toMatchObject({ lastActivitySource: 'file', state: 'quiet' });
    expect(card(clean, 3, 2)).toMatchObject({ lastActivitySource: 'chat', state: 'active', chats: 2 });
  });
  it('Suggest archive: only Dormant with nothing unsaved, and never before the folder was read', () => {
    expect(card(clean, 200).suggestArchive).toBe(true);
    expect(card(clean, 30).suggestArchive).toBe(false);
    expect(card({ ...clean, dirty: 1 }, 200)).toMatchObject({ suggestArchive: false, unsaved: true });
    expect(card({ ...clean, unpushed: 2 }, 200).suggestArchive).toBe(false);
    expect(card({ ...clean, remote: null }, 200)).toMatchObject({ suggestArchive: false, unsavedReasons: ['noRemote'] });
    expect(card({ ...clean, git: false, remote: null, dirty: null, unpushed: null }, 200).suggestArchive).toBe(true);
    expect(card(null, 200).suggestArchive).toBe(false);
  });
  it('a git answer that failed is unknown, never "0 unsaved"', () => {
    const c = card({ ...clean, dirty: null, unpushed: null }, 200);
    expect(c).toMatchObject({ dirty: null, unpushed: null, unsaved: false });
  });
});

describe('ProjectCardService (IDX-706)', () => {
  function setup(read?: (path: string) => Promise<CardFacts> | CardFacts) {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const calls: string[] = [];
    let live = 0; let peak = 0;
    const facts: CardFacts = { description: 'd', descriptionSource: 'README.md', stack: ['Rust'], monorepo: false, git: false, remote: null, branch: null, dirty: null, unpushed: null, lastCommitAt: null, lastFileAt: env.deps.now(), folderMissing: false, sampled: false };
    const service = new ProjectCardService({
      db: env.deps.db, now: env.deps.now, log: () => undefined, projects, tickMs: 1,
      read: async (path) => { calls.push(path); live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live--; return read ? read(path) : facts; },
    });
    const make = (name: string) => { const p = join(env.root, 'code', name); mkdirSync(p, { recursive: true }); return projects.create({ path: p }); };
    return { projects, service, calls, peak: () => peak, make, facts };
  }

  it('answers at once without waiting for the read, then serves the cached card', async () => {
    const { service, make, calls } = setup();
    const p = make('a');
    const first = service.cards();
    expect(first.cards).toHaveLength(1);
    expect(first.cards[0]).toMatchObject({ projectId: p.id, computedAt: null, suggestArchive: false });
    expect(first.refreshing).toBe(1);
    await service.idle();
    const second = service.cards();
    expect(second.cards[0]).toMatchObject({ description: 'd', stack: ['Rust'], computedAt: env.deps.now() });
    expect(second.refreshing).toBe(0);
    expect(calls).toHaveLength(1);
    service.dispose();
  });

  it('reads again only after refreshMinMs, and a forced ask only after forceMinMs', async () => {
    const { service, make, calls } = setup();
    make('a');
    service.cards(); await service.idle();
    env.tick(PROJECT_CARDS.forceMinMs - 1);
    service.cards({ refresh: true }); await service.idle();
    expect(calls).toHaveLength(1);
    env.tick(1);
    expect(service.cards({ refresh: true }).refreshing).toBe(1); await service.idle();
    expect(calls).toHaveLength(2);
    env.tick(PROJECT_CARDS.refreshMinMs - 1);
    service.cards(); await service.idle();
    expect(calls).toHaveLength(2);
    env.tick(1);
    service.cards(); await service.idle();
    expect(calls).toHaveLength(3);
    service.dispose();
  });

  it('caps the work per tick', async () => {
    const { service, make, calls, peak } = setup();
    for (let i = 0; i < 8; i++) make(`p${i}`);
    expect(service.cards().refreshing).toBe(8);
    await service.idle();
    expect(calls).toHaveLength(8);
    expect(peak()).toBeLessThanOrEqual(PROJECT_CARDS.perTick);
    expect(service.cards().cards.every((c) => c.computedAt !== null)).toBe(true);
    service.dispose();
  });

  it('a changed path rereads, a failed read keeps the service going, archived and quick projects are not listed', async () => {
    const { service, make, projects } = setup((path) => { if (path.endsWith('bad')) throw new Error('boom'); return { description: path, descriptionSource: null, stack: [], monorepo: false, git: false, remote: null, branch: null, dirty: null, unpushed: null, lastCommitAt: null, lastFileAt: null, folderMissing: false, sampled: false }; });
    const good = make('good'); make('bad'); const arch = make('arch');
    projects.archive(arch.id);
    const r = service.cards(); await service.idle();
    expect(r.cards.map((c) => c.projectId)).toEqual(expect.arrayContaining([good.id]));
    expect(r.cards.find((c) => c.projectId === arch.id)).toBeUndefined();
    const after = service.cards();
    expect(after.cards.find((c) => c.projectId === good.id)?.description).toMatch(/good$/);
    expect(after.cards.find((c) => c.description === null && c.computedAt === null)).toBeDefined(); // the failed one stays "not read yet"
    service.dispose();
  });

  it('chat numbers are live from the database and archived ids can be asked for by name', async () => {
    const { service, make, projects } = setup();
    const p = make('chatty');
    const ins = env.deps.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, last_activity_at, archived) VALUES (?, ?, 'gemini', ?, 't', 'idle', 1, 1, 1, ?, ?)");
    ins.run('s1', p.id, 'claude', 111, 0); ins.run('s2', p.id, 'claude', 222, 0); ins.run('s3', p.id, 'claude', 999, 1); ins.run('s4', p.id, 'shell', 888, 0);
    const c = service.cards({ ids: [p.id] }).cards[0]!;
    expect(c).toMatchObject({ chats: 2, lastActivityAt: 222, lastActivitySource: 'chat' });
    await service.idle();
    projects.archive(p.id);
    expect(service.cards({ ids: [p.id] }).cards).toHaveLength(1);
    expect(service.cards().cards).toHaveLength(0);
    service.dispose();
  });

  it('keeps the cache only for projects that exist', async () => {
    const { service, make } = setup();
    const a = make('a');
    service.cards(); await service.idle();
    env.deps.db.prepare("INSERT INTO project_cards (project_id, path, facts, computed_at) VALUES ('ghost', '/x', '{}', 1)").run();
    const fresh = new ProjectCardService({ db: env.deps.db, now: env.deps.now, log: () => undefined, projects: new ProjectService(env.deps), read: async () => { throw new Error('unused'); } });
    fresh.cards();
    const ids = (env.deps.db.prepare('SELECT project_id FROM project_cards').all() as Array<{ project_id: string }>).map((r) => r.project_id);
    expect(ids).toEqual([a.id]);
    fresh.dispose(); service.dispose();
  });
});

describe('IDX-1555 a folder worked in from a terminal is not Dormant', () => {
  function setup(outside: (() => Array<{ folder: string; lastActivityAt: number }> | null) | undefined) {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const old = env.deps.now() - 200 * DAY;
    const facts: CardFacts = { description: 'd', descriptionSource: 'README.md', stack: [], monorepo: false, git: false, remote: null, branch: null, dirty: null, unpushed: null, lastCommitAt: null, lastFileAt: old, folderMissing: false, sampled: false };
    const service = new ProjectCardService({ db: env.deps.db, now: env.deps.now, log: () => undefined, projects, tickMs: 1, read: async () => facts, outside });
    const path = join(env.root, 'code', 'term');
    mkdirSync(path, { recursive: true });
    return { service, project: projects.create({ path }), path };
  }
  it('recent saved chats in the folder make it Active, with "chat" as the source and no archive suggestion', async () => {
    let path = '';
    const s = setup(() => [{ folder: `${path}/`, lastActivityAt: Date.now() }]);
    path = s.path;
    s.service.cards(); await s.service.idle();
    const card = s.service.cards().cards[0]!;
    expect(card).toMatchObject({ state: 'active', suggestArchive: false, lastActivitySource: 'chat' });
    s.service.dispose();
  });
  it('unknown (null) or no entry for the folder changes nothing: Dormant, archive suggested, as before', async () => {
    for (const outside of [() => null, () => [{ folder: '/somewhere/else', lastActivityAt: Date.now() }], undefined] as const) {
      const s = setup(outside);
      s.service.cards(); await s.service.idle();
      expect(s.service.cards().cards[0]).toMatchObject({ state: 'dormant', suggestArchive: true });
      s.service.dispose();
      env.cleanup();
    }
  });
});
