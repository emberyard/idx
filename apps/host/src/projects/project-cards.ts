import { execFile } from 'node:child_process';
import type { Dirent } from 'node:fs';
import { lstat, open, opendir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { UNITS } from '@idx/protocol/config';
import { gitReadEnv, guardArgs } from '../git/safe-git.js';
import { PROJECT_CARDS, cardState } from '@idx/protocol/config-project-cards';
import type { Project, ProjectCard } from '@idx/protocol/schemas';

/**
 * IDX-706 phase 1: the "what is this" card of a project, built by rules only. It reads files (README, manifests, a cheap mtime sample)
 * and asks `git` local questions (config, status, rev-list, log). No model, no network (git is never told to fetch), and nothing is
 * written anywhere: git runs with `--no-optional-locks` so even `status` leaves the index alone. The only write is the cache row in
 * IDX's own database, done by `ProjectCardService`.
 */

/** What reading a folder finds. Everything that goes stale with the folder; chat counts and the state are added when a card is composed. */
export interface CardFacts {
  description: string | null;
  descriptionSource: string | null;
  stack: string[];
  monorepo: boolean;
  git: boolean;
  remote: string | null;
  branch: string | null;
  dirty: number | null;
  unpushed: number | null;
  lastCommitAt: number | null;
  lastFileAt: number | null;
  folderMissing: boolean;
  sampled: boolean;
}

export type RunGit = (cwd: string, args: string[]) => Promise<string | null>;

const C = PROJECT_CARDS;
const IGNORE = new Set<string>(C.ignoreDirs);

// ---------- git (local questions only) ----------

/** Runs git with a timeout; null = it failed, timed out or is missing (the fact then reads "unknown", never 0). At most `gitConcurrency` run at once. */
export function makeGitRunner(opts: { timeoutMs?: number; concurrency?: number } = {}): RunGit {
  const timeout = opts.timeoutMs ?? C.git.timeoutMs;
  const limit = opts.concurrency ?? C.gitConcurrency;
  let running = 0;
  const waiting: Array<() => void> = [];
  const slot = async (): Promise<void> => {
    if (running < limit) { running++; return; }
    await new Promise<void>((resolve) => waiting.push(resolve));
  };
  const release = (): void => { const next = waiting.shift(); if (next) next(); else running--; };
  return async (cwd, args) => {
    await slot();
    try {
      const env = await gitReadEnv(cwd, { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' });
      if (env === null) return null;
      return await new Promise<string | null>((resolve) => {
        execFile('git', ['--no-optional-locks', '-C', cwd, ...guardArgs(args)], {
          timeout, maxBuffer: C.git.maxBufferBytes, windowsHide: true,
          env,
        }, (err, stdout) => resolve(err ? null : String(stdout)));
      });
    } finally { release(); }
  };
}

/** `owner/repo` for GitHub, `host:path` for other hosts, credentials always dropped; null for an empty url. */
export function shortRemote(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(u);
  let host: string; let path: string;
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) { host = scp[1]!; path = scp[2]!; }
  else {
    const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/?(.*)$/i.exec(u);
    // A local path or an odd url: shown as it is (no credentials can be in a path). Too long: the middle is cut, so the end (the repo name) stays.
    if (!m) return u.length > C.remoteMaxChars ? cutMiddle(u, C.remoteMaxChars) : u;
    host = m[1]!; path = m[2]!;
  }
  path = path.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
  if (!path) return host;
  return host.toLowerCase() === 'github.com' ? path : `${host}:${path}`;
}

async function readGit(cwd: string, run: RunGit): Promise<Pick<CardFacts, 'remote' | 'branch' | 'dirty' | 'unpushed' | 'lastCommitAt'>> {
  const [branchOut, remotesOut, statusOut, logOut] = await Promise.all([
    run(cwd, ['branch', '--show-current']),
    run(cwd, ['config', '--get-regexp', '^remote\\..*\\.url$']),
    run(cwd, ['status', '--porcelain=v1', '--untracked-files=normal']),
    run(cwd, ['log', '-1', '--format=%ct']),
  ]);
  let branch = branchOut === null ? null : branchOut.trim() || null;
  if (branch === null && branchOut !== null) {
    const sha = await run(cwd, ['rev-parse', '--short', 'HEAD']);
    branch = sha?.trim() ? `detached ${sha.trim()}` : null;
  }
  let remote: string | null = null;
  if (remotesOut) {
    const lines = remotesOut.split('\n').map((l) => /^remote\.(.+)\.url\s+(.+)$/.exec(l.trim())).filter((m): m is RegExpExecArray => m !== null);
    const pick = lines.find((m) => m[1] === 'origin') ?? lines[0];
    if (pick) remote = shortRemote(pick[2]!);
  }
  const dirty = statusOut === null ? null : Math.min(statusOut.split('\n').filter((l) => l.length > 0).length, C.git.maxStatusLines);
  let unpushed: number | null = null;
  if (remote !== null) {
    // Commits no remote-tracking branch has: reads local refs only (the last fetch), so it can lag the real remote but never touches the network.
    const n = await run(cwd, ['rev-list', '--count', 'HEAD', '--not', '--remotes']);
    const v = n === null || n.trim() === '' ? Number.NaN : Number(n.trim());
    unpushed = Number.isInteger(v) ? v : null;
  }
  const t = logOut === null || logOut.trim() === '' ? Number.NaN : Number(logOut.trim());
  return { remote, branch, dirty, unpushed, lastCommitAt: Number.isFinite(t) ? t * UNITS.secondMs : null };
}

// ---------- README and manifests ----------

const stripInline = (s: string): string => s
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/[*_`~]+/g, '').replace(/\s+#+\s*$/, '').replace(/\s+/g, ' ').trim();

const clip = (s: string): string => (s.length > C.descriptionMaxChars ? `${s.slice(0, C.descriptionMaxChars - 1).trimEnd()}…` : s);

/** A README's first heading plus the first sentence under it (markdown stripped, at most `descriptionMaxChars`). null = nothing usable. */
export function describeReadme(text: string): string | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let i = 0;
  if (lines[0]?.trim() === '---') { const end = lines.findIndex((l, k) => k > 0 && l.trim() === '---'); if (end > 0) i = end + 1; }
  let heading: string | null = null;
  let fence = false;
  let sentence: string | null = null;
  const junk = (l: string): boolean => /^\s*(?:\[!\[|!\[|<img|<picture|<p\b|<div|<\/|<br|<a\b|<!--|\||[-*_=]{3,}\s*$|>\s*\[!)/i.test(l) || /^\s*[\[\]()]*\s*$/.test(l);
  for (; i < lines.length && i < C.readmeMaxLines; i++) {
    const raw = lines[i]!;
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence) continue;
    const line = raw.trim();
    if (!line) { if (sentence) break; continue; }
    const atx = /^#{1,6}\s+(.*)$/.exec(line);
    if (atx) {
      const h = stripInline(atx[1]!);
      if (heading === null && h) { heading = h; continue; }
      if (sentence) break;
      continue;
    }
    if (/^[=-]{3,}\s*$/.test(lines[i + 1]?.trim() ?? '') && heading === null && !junk(line)) { heading = stripInline(line); i++; continue; }
    if (junk(raw)) continue;
    const plain = stripInline(line.replace(/^[-*+]\s+/, '').replace(/^>\s*/, ''));
    if (!plain) continue;
    sentence = plain;
    // keep reading the paragraph only while the first sentence is not finished
    const m = /^(.+?[.!?])(?:\s|$)/.exec(plain);
    if (m) { sentence = m[1]!; break; }
    const next = lines[i + 1]?.trim() ?? '';
    if (!next || /^#{1,6}\s/.test(next)) break;
  }
  if (heading && sentence && !heading.toLowerCase().includes(sentence.toLowerCase().slice(0, C.headingEchoChars))) return clip(`${heading}: ${sentence.replace(/\.$/, '')}`);
  const one = heading ?? sentence;
  return one ? clip(one) : null;
}

/** The first line of a CLAUDE.md / AGENTS.md that says something (headings lose their #). */
export function describeNotes(text: string): string | null {
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/).slice(0, C.notesMaxLines)) {
    const s = stripInline(raw.replace(/^#+\s*/, '').replace(/^[-*]\s+/, ''));
    if (s && !/^(?:---|```)/.test(s)) return clip(s);
  }
  return null;
}

const tomlString = (text: string, section: RegExp, key: string): string | null => {
  const m = section.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(/^\[/m);
  const body = end >= 0 ? rest.slice(0, end) : rest;
  const k = new RegExp(`^${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm').exec(body);
  return k ? k[1]!.replace(/\\"/g, '"') : null;
};

async function readHead(file: string, bytes: number): Promise<string | null> {
  try {
    const fh = await open(file, 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await fh.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally { await fh.close(); }
  } catch { return null; }
}

/** A small manifest in full, or null when it is missing, unreadable or bigger than `manifestMaxBytes` (never read into memory). */
async function readManifest(dir: string, name: string): Promise<string | null> {
  const text = await readHead(join(dir, name), C.manifestMaxBytes + 1);
  return text === null || Buffer.byteLength(text) > C.manifestMaxBytes ? null : text;
}

interface Listing { names: Set<string>; dirs: string[]; total: number; cut: boolean }

/** The entries of a folder, capped: a folder with a huge number of entries is cut and flagged, never read to the end. */
async function list(dir: string, huge: number = C.sample.hugeDirEntries): Promise<Listing | null> {
  try {
    const d = await opendir(dir);
    const names = new Set<string>(); const dirs: string[] = [];
    let total = 0; let cut = false;
    try {
      for await (const e of d) {
        if (total >= huge) { cut = true; break; }
        total++;
        names.add(e.name);
        if (e.isDirectory()) dirs.push(e.name);
      }
    } finally { await d.close().catch(() => undefined); }
    return { names, dirs, total, cut };
  } catch { return null; }
}

const PM_FILES: Array<[string, string]> = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'Yarn'], ['bun.lock', 'Bun'], ['bun.lockb', 'Bun'], ['package-lock.json', 'npm']];
const NODE_DEPS: Array<[string, string]> = [
  ['typescript', 'TypeScript'], ['react-native', 'React Native'], ['expo', 'Expo'], ['electron', 'Electron'], ['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['svelte', 'Svelte'],
  ['astro', 'Astro'], ['vite', 'Vite'], ['express', 'Express'], ['fastify', 'Fastify'], ['tailwindcss', 'Tailwind'],
];

interface PackageJson { description?: unknown; workspaces?: unknown; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
const parseJson = (text: string | null): PackageJson | null => { if (text === null) return null; try { const v = JSON.parse(text) as unknown; return v && typeof v === 'object' ? (v as PackageJson) : null; } catch { return null; } };

/** The stack of one folder from the manifests it holds (languages and frameworks first, tooling last). */
async function stackOf(dir: string, names: Set<string>): Promise<{ stack: string[]; pkg: PackageJson | null; manifests: Record<string, string | null> }> {
  const out: string[] = []; const add = (s: string): void => { if (!out.includes(s)) out.push(s); };
  const manifests: Record<string, string | null> = {};
  let pkg: PackageJson | null = null;
  if (names.has('package.json')) {
    manifests['package.json'] = await readManifest(dir, 'package.json');
    pkg = parseJson(manifests['package.json']);
    const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
    if (names.has('tsconfig.json') || 'typescript' in deps) add('TypeScript'); else add('JavaScript');
    for (const [dep, label] of NODE_DEPS) if (dep in deps && label !== 'TypeScript') add(label);
  }
  if (names.has('pyproject.toml') || names.has('requirements.txt') || names.has('setup.py') || names.has('Pipfile')) {
    add('Python');
    if (names.has('uv.lock')) add('uv'); else if (names.has('poetry.lock')) add('Poetry');
  }
  if (names.has('Cargo.toml')) add('Rust');
  if (names.has('go.mod') || names.has('go.work')) add('Go');
  if (names.has('Package.swift') || [...names].some((n) => n.endsWith('.xcodeproj') || n.endsWith('.xcworkspace'))) add('Swift');
  if (names.has('build.gradle') || names.has('build.gradle.kts') || names.has('pom.xml')) add('JVM');
  if (names.has('Gemfile')) add('Ruby');
  if (names.has('composer.json')) add('PHP');
  if (names.has('mix.exs')) add('Elixir');
  if (names.has('pubspec.yaml')) add('Dart');
  if (names.has('CMakeLists.txt')) add('C/C++');
  if ([...names].some((n) => n.endsWith('.tf'))) add('Terraform');
  if (out.length === 0 && names.has('index.html')) add('Static site');
  for (const [file, label] of PM_FILES) if (names.has(file)) { add(label); break; }
  if (names.has('Dockerfile') || names.has('docker-compose.yml') || names.has('docker-compose.yaml') || names.has('compose.yaml')) add('Docker');
  return { stack: out, pkg, manifests };
}

// ---------- activity sampling ----------

/** The newest modification time in the folder, from a capped sample: the top level, then the busiest few folders one level down. */
async function sampleFiles(root: string, top: Listing): Promise<{ at: number | null; sampled: boolean }> {
  const started = Date.now();
  let stats = 0; let newest: number | null = null; let sampled = top.cut;
  const over = (): boolean => stats >= C.sample.maxStats || Date.now() - started > C.sample.maxMs;
  const note = (ms: number): void => { if (newest === null || ms > newest) newest = ms; };
  try { note((await lstat(root)).mtimeMs); } catch { /* gone */ }
  const dirMtimes: Array<{ name: string; ms: number }> = [];
  let seen = 0;
  for (const name of top.names) {
    if (IGNORE.has(name)) continue;
    if (++seen > C.sample.maxEntriesPerDir || over()) { sampled = true; break; }
    stats++;
    try {
      const st = await lstat(join(root, name));
      if (st.isSymbolicLink()) continue;
      if (name !== '.DS_Store') note(st.mtimeMs);
      if (st.isDirectory() && !name.startsWith('.')) dirMtimes.push({ name, ms: st.mtimeMs });
    } catch { /* vanished */ }
  }
  dirMtimes.sort((a, b) => b.ms - a.ms);
  for (const { name } of dirMtimes.slice(0, C.sample.maxSubdirs)) {
    if (over()) { sampled = true; break; }
    let entries: Dirent[];
    try { entries = await readdir(join(root, name), { withFileTypes: true }); } catch { continue; }
    if (entries.length > C.sample.maxEntriesPerDir) sampled = true;
    for (const e of entries.slice(0, C.sample.maxEntriesPerDir)) {
      if (over()) { sampled = true; break; }
      if (e.name === '.DS_Store' || IGNORE.has(e.name)) continue;
      stats++;
      try { const st = await lstat(join(root, name, e.name)); if (!st.isSymbolicLink()) note(st.mtimeMs); } catch { /* vanished */ }
    }
  }
  return { at: newest, sampled };
}

// ---------- the reader ----------

const EMPTY: CardFacts = {
  description: null, descriptionSource: null, stack: [], monorepo: false, git: false, remote: null, branch: null, dirty: null, unpushed: null,
  lastCommitAt: null, lastFileAt: null, folderMissing: false, sampled: false,
};

/** Reads one folder. Never throws: a folder that cannot be read reads as "missing". `hugeDirEntries` overrides the sample cap for tests. */
export async function readCardFacts(path: string, run: RunGit = makeGitRunner(), hugeDirEntries: number = C.sample.hugeDirEntries): Promise<CardFacts> {
  const top = await list(path, hugeDirEntries);
  if (!top) return { ...EMPTY, folderMissing: true };
  const names = top.names;
  const isGit = names.has('.git');
  const gitP = isGit ? readGit(path, run) : Promise.resolve(null);
  const sampleP = sampleFiles(path, top);

  const here = await stackOf(path, names);
  const stack = [...here.stack];
  const rootToml = names.has('Cargo.toml') ? await readManifest(path, 'Cargo.toml') : null;
  const pyToml = names.has('pyproject.toml') ? await readManifest(path, 'pyproject.toml') : null;
  const monorepo = names.has('pnpm-workspace.yaml') || names.has('turbo.json') || names.has('nx.json') || names.has('lerna.json') || names.has('go.work')
    || here.pkg?.workspaces !== undefined || (rootToml !== null && /^\[workspace\]/m.test(rootToml));
  if (monorepo) {
    let children = 0;
    for (const sub of C.monorepoDirs) {
      if (!top.dirs.includes(sub)) continue;
      const sl = await list(join(path, sub));
      if (!sl) continue;
      for (const child of sl.dirs) {
        if (IGNORE.has(child) || child.startsWith('.')) continue;
        if (++children > C.monorepoMaxChildren) break;
        const cl = await list(join(path, sub, child));
        if (!cl) continue;
        for (const s of (await stackOf(join(path, sub, child), cl.names)).stack) if (!stack.includes(s)) stack.push(s);
      }
    }
  }

  // The one line: README heading + first sentence, else a manifest description, else the first line of CLAUDE.md / AGENTS.md.
  let description: string | null = null; let descriptionSource: string | null = null;
  const readme = C.readmeNames.find((n) => names.has(n)) ?? [...names].find((n) => /^readme(\.[a-z]+)?$/i.test(n));
  if (readme) {
    const text = await readHead(join(path, readme), C.readmeBytes);
    const d = text === null ? null : describeReadme(text);
    if (d) { description = d; descriptionSource = readme; }
  }
  if (!description && typeof here.pkg?.description === 'string' && here.pkg.description.trim()) { description = clip(stripInline(here.pkg.description)); descriptionSource = 'package.json'; }
  if (!description && pyToml) {
    const d = tomlString(pyToml, /^\[project\]\s*$/m, 'description') ?? tomlString(pyToml, /^\[tool\.poetry\]\s*$/m, 'description');
    if (d?.trim()) { description = clip(stripInline(d)); descriptionSource = 'pyproject.toml'; }
  }
  if (!description && rootToml) {
    const d = tomlString(rootToml, /^\[package\]\s*$/m, 'description');
    if (d?.trim()) { description = clip(stripInline(d)); descriptionSource = 'Cargo.toml'; }
  }
  if (!description) {
    for (const n of ['CLAUDE.md', 'AGENTS.md']) {
      if (!names.has(n)) continue;
      const text = await readHead(join(path, n), C.readmeBytes);
      const d = text === null ? null : describeNotes(text);
      if (d) { description = d; descriptionSource = n; break; }
    }
  }

  const [g, s] = await Promise.all([gitP, sampleP]);
  return {
    description, descriptionSource, stack: stack.slice(0, 8), monorepo, git: isGit,
    remote: g?.remote ?? null, branch: g?.branch ?? null, dirty: g?.dirty ?? null, unpushed: g?.unpushed ?? null,
    lastCommitAt: g?.lastCommitAt ?? null, lastFileAt: s.at, folderMissing: false, sampled: s.sampled,
  };
}

// ---------- composing a card ----------

export interface ChatFacts { chats: number; lastChatAt: number | null }

/** Facts + the live chat numbers + the clock = the card. `facts` null = not read yet (no state claim that depends on files, no archive suggestion). */
export function composeCard(project: Pick<Project, 'id'>, facts: CardFacts | null, chat: ChatFacts, computedAt: number | null, now: number): ProjectCard {
  const f = facts ?? EMPTY;
  const times: Array<[number | null, 'chat' | 'commit' | 'file']> = [[chat.lastChatAt, 'chat'], [f.lastCommitAt, 'commit'], [f.lastFileAt, 'file']];
  let at: number | null = null; let source: 'chat' | 'commit' | 'file' | null = null;
  for (const [t, s] of times) if (t !== null && (at === null || t > at)) { at = t; source = s; }
  const reasons: Array<'dirty' | 'unpushed' | 'noRemote'> = [];
  if ((f.dirty ?? 0) > 0) reasons.push('dirty');
  if ((f.unpushed ?? 0) > 0) reasons.push('unpushed');
  if (f.git && f.remote === null) reasons.push('noRemote');
  // ticket 2002: a committed repository with no remote has nothing unsaved. It still is the only copy, so it is not suggested for archive.
  const unsaved = reasons.some((r) => r !== 'noRemote');
  const state = cardState(at, now);
  return {
    projectId: project.id, description: f.description, descriptionSource: f.descriptionSource, stack: f.stack, monorepo: f.monorepo, git: f.git,
    remote: f.remote, branch: f.branch, dirty: f.dirty, unpushed: f.unpushed, chats: chat.chats, lastActivityAt: at, lastActivitySource: source,
    state, unsaved, unsavedReasons: reasons, suggestArchive: facts !== null && state === 'dormant' && reasons.length === 0, folderMissing: f.folderMissing, sampled: f.sampled, computedAt,
  };
}

/** `max` characters at most: the start and the end with one … between them (the end is the half that names the repo). */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = max - 1;
  const tail = Math.ceil(keep / 2);
  return `${text.slice(0, keep - tail)}…${text.slice(text.length - tail)}`;
}
