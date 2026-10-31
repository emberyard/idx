import { realpathSync } from 'node:fs';
import { cpus, homedir, loadavg } from 'node:os';
import { stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { cardState } from '@idx/protocol/config-project-cards';
import { defaultFoundConfig, FOUND_FOLDERS, type FoundCli, type FoundConfig } from '@idx/protocol/config-found-folders';
import { labCap } from '@idx/protocol/labs';
import type { FoundConfigSchema, FoundDuplicate, FoundFolder, FoundListResult, FoundScanStatus, Project } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import { type CardFacts, composeCard, makeGitRunner, readCardFacts, type RunGit } from '../projects/project-cards.js';
import { type CliFolder, readCliFolders } from './found-cli-stores.js';
import { type Candidate, classifyPath, makeExcluder, resolveCliFolder, scanTree, underPath } from './found-scan.js';

const F = FOUND_FOLDERS;

interface Row { path: string; kind: 'repo' | 'worktree' | 'folder'; main_path: string | null; branch: string | null; facts: string | null; sig: string | null; clis: string; read_at: number | null; seen_at: number }
interface Touch { cli: FoundCli; lastAt: number | null }

export interface FoundServiceDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  labs: Pick<LabsService, 'state' | 'row' | 'subscribe'>;
  /** The projects (archived too), so a folder that is already a project is not offered again. */
  projects: { list(opts?: { includeArchived?: boolean }): Project[] };
  /** Tests: another home folder, git, card reader, pause, load. */
  home?: string | undefined;
  runGit?: RunGit | undefined;
  read?: ((path: string, run: RunGit) => Promise<CardFacts>) | undefined;
  tickMs?: number | undefined;
  loaded?: (() => boolean) | undefined;
  scratchPrefixes?: readonly string[] | undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms).unref(); });

/**
 * IDX-725: Found folders (Labs, ships Off). Nothing runs at host start. A pass starts only when the renderer asks (`list` with `kick`, or `scan`) or
 * on the slow timer that the first ask arms, and only while the switch is not Off. A pass walks the roots (capped per tick), reads the CLIs' history
 * stores, groups worktrees under their main repo, and reads the "what is this" cards a few at a time. Everything it knows about a folder goes to IDX's own
 * tables (`found_folders`, `found_ignores`); no folder is ever written, and no project is ever added from here.
 */
export class FoundFoldersService {
  private readonly home: string;
  private readonly run: RunGit;
  private stopped = false;
  private abort = false;
  private pass: Promise<void> | null = null;
  private cards: Promise<void> | null = null;
  private queue: string[] = [];
  private inFlight = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private status: FoundScanStatus = { running: false, startedAt: null, finishedAt: null, dirsListed: 0, reading: 0, partial: false, skippedHuge: 0, error: null };
  private loadedStatus = false;
  private unsub: () => void;

  constructor(private readonly d: FoundServiceDeps) {
    this.home = d.home ?? homedir();
    this.run = d.runGit ?? makeGitRunner();
    this.unsub = d.labs.subscribe(() => { if (!this.enabled()) this.halt(); });
  }

  // ---------- the switch ----------

  private enabled(): boolean { return this.d.labs.state(F.labId) !== 'off'; }

  /** Off: stop the pass and the card reads at once and disarm the timer. Nothing already saved is deleted. */
  private halt(): void {
    this.abort = true;
    this.queue = [];
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  dispose(): void { this.stopped = true; this.halt(); this.unsub(); }

  /** Tests wait on this instead of sleeping: resolves when no pass runs and no card is being read. */
  async idle(): Promise<void> {
    for (;;) {
      const p = this.pass ?? this.cards;
      if (!p) return;
      await p;
    }
  }

  // ---------- config ----------

  config(): FoundConfigSchema {
    const c = this.readConfig();
    const def = defaultFoundConfig();
    const same = JSON.stringify(c) === JSON.stringify(def);
    return { ...c, isDefault: same };
  }

  private readConfig(): FoundConfig {
    const def = defaultFoundConfig();
    try {
      const r = this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(F.configKey) as { value: string } | undefined;
      if (!r) return def;
      const v = JSON.parse(r.value) as Partial<FoundConfig>;
      const list = (x: unknown, max: number): string[] | null => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= F.maxPatternChars))].slice(0, max) : null);
      const roots = list(v.roots, F.maxRoots)?.filter((s) => s.startsWith('/') || s.startsWith('~'));
      const excludes = list(v.excludes, F.maxExcludes);
      const depth = Number.isInteger(v.depth) ? Math.min(F.depth.max, Math.max(F.depth.min, v.depth as number)) : def.depth;
      return { roots: roots && roots.length > 0 ? roots : def.roots, excludes: excludes ?? def.excludes, depth };
    } catch (err) { this.d.log('found folders: config unreadable, using the defaults', err); return def; }
  }

  setConfig(p: { roots?: string[] | undefined; excludes?: string[] | undefined; depth?: number | undefined; reset?: boolean | undefined }): FoundConfigSchema {
    if (p.reset) { this.d.db.prepare('DELETE FROM settings WHERE key = ?').run(F.configKey); return this.config(); }
    const cur = this.readConfig();
    const clean = (xs: string[]): string[] => [...new Set(xs.map((s) => s.trim()).filter((s) => s.length > 0))];
    const roots = p.roots !== undefined ? clean(p.roots) : cur.roots;
    if (roots.length === 0 || roots.some((r) => !(r.startsWith('/') || r.startsWith('~')))) throw new Error(F.copy.settingsInvalid);
    const next: FoundConfig = {
      roots: roots.slice(0, F.maxRoots),
      excludes: p.excludes !== undefined ? clean(p.excludes).slice(0, F.maxExcludes) : cur.excludes,
      depth: p.depth !== undefined ? Math.min(F.depth.max, Math.max(F.depth.min, p.depth)) : cur.depth,
    };
    this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(F.configKey, JSON.stringify(next));
    return this.config();
  }

  // ---------- asks ----------

  list(p: { kick?: boolean | undefined } = {}): FoundListResult {
    if (!this.enabled()) return this.empty();
    this.loadStatus();
    if (p.kick) {
      this.arm();
      const age = this.status.finishedAt === null ? Number.POSITIVE_INFINITY : this.d.now() - this.status.finishedAt;
      if (!this.status.running && age >= F.staleMs) this.start();
    }
    return this.compose();
  }

  scan(): FoundListResult {
    if (!this.enabled()) return this.empty();
    this.loadStatus();
    this.arm();
    this.start();
    return this.compose();
  }

  ignore(path: string, scope: 'folder' | 'parent' = 'folder'): FoundListResult {
    if (!isAbsolute(path)) throw new Error('A full folder path is needed.');
    const target = scope === 'parent' ? dirname(path) : path;
    this.d.db.prepare("INSERT INTO found_ignores (path, scope, created_at) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET scope = excluded.scope").run(target, scope === 'parent' ? 'parent' : 'folder', this.d.now());
    return this.enabled() ? this.compose() : this.empty();
  }

  restore(): FoundListResult {
    this.d.db.prepare('DELETE FROM found_ignores').run();
    return this.enabled() ? this.compose() : this.empty();
  }

  private empty(): FoundListResult { return { enabled: false, cap: null, folders: [], ignored: 0, scan: { ...this.status, running: false, reading: 0 } }; }

  /** The finish time and counts of the last pass survive a restart (one settings row). */
  private loadStatus(): void {
    if (this.loadedStatus) return;
    this.loadedStatus = true;
    try {
      const r = this.d.db.prepare("SELECT value FROM settings WHERE key = 'found:scan'").get() as { value: string } | undefined;
      if (r) { const v = JSON.parse(r.value) as Partial<FoundScanStatus>; this.status = { ...this.status, finishedAt: typeof v.finishedAt === 'number' ? v.finishedAt : null, startedAt: typeof v.startedAt === 'number' ? v.startedAt : null, dirsListed: v.dirsListed ?? 0, partial: v.partial === true, skippedHuge: v.skippedHuge ?? 0 }; }
    } catch (err) { this.d.log('found folders: last-scan row unreadable', err); }
  }

  private arm(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => { if (this.enabled() && !this.pass) this.start(); }, F.periodicMs);
    this.timer.unref();
  }

  private start(): void {
    if (this.pass || this.stopped) return;
    this.abort = false;
    this.status = { ...this.status, running: true, startedAt: this.d.now(), dirsListed: 0, partial: false, skippedHuge: 0, error: null };
    this.pass = this.walk().catch((err) => { this.d.log('found folders: pass failed', err); this.status = { ...this.status, error: err instanceof Error ? err.message : String(err) }; })
      .finally(() => { this.status = { ...this.status, running: false }; this.pass = null; });
  }

  // ---------- the pass ----------

  private loaded(): boolean { return (this.d.loaded ?? (() => loadavg()[0]! > cpus().length))(); }

  /** Yield between ticks, and wait out a busy Mac (a few looks, then carry on at the slow pace). */
  private async pause(): Promise<void> {
    await sleep(this.d.tickMs ?? F.walk.tickMs);
    for (let i = 0; i < F.load.backoffMax && !this.abort && this.loaded(); i++) await sleep(this.d.tickMs !== undefined ? this.d.tickMs : F.load.backoffMs);
  }

  private stopNow = (): boolean => this.abort || this.stopped || !this.enabled();

  private isScratch(path: string): boolean {
    return (this.d.scratchPrefixes ?? F.scratchPrefixes).some((s) => underPath(path, s)) && !underPath(path, this.home);
  }

  private async walk(): Promise<void> {
    const cfg = this.readConfig();
    const t0 = this.d.now();
    const hooks = { pause: () => this.pause(), stopped: this.stopNow };
    const tree = await scanTree(cfg, this.home, hooks);
    this.status = { ...this.status, dirsListed: tree.dirsListed, partial: tree.partial, skippedHuge: tree.skippedHuge };
    if (tree.aborted || this.stopNow()) { this.status = { ...this.status, running: false }; return; }

    // The CLIs' own history: strongest signal ("you worked here with Grok").
    const exclude = makeExcluder(cfg.excludes, this.home);
    const cli = await readCliFolders(this.home, { pause: () => this.pause(), isStopped: this.stopNow });
    const byPath = new Map<string, Candidate>();
    for (const c of tree.candidates) byPath.set(c.path, c);
    const touches = new Map<string, Touch[]>();
    const memo = new Map<string, Candidate | null>();
    let n = 0;
    for (const f of cli) {
      if (this.stopNow()) return;
      if (++n % F.walk.dirsPerTick === 0) await this.pause();
      if (!this.cliPathOk(f, exclude)) continue;
      let c = memo.get(f.path);
      if (c === undefined) { c = await resolveCliFolder(f.path, this.home).catch(() => null); memo.set(f.path, c); }
      if (!c || !this.cliPathOk({ ...f, path: c.path }, exclude)) continue;
      if (!byPath.has(c.path)) byPath.set(c.path, c);
      const list = touches.get(c.path) ?? [];
      const old = list.find((t) => t.cli === f.cli);
      if (old) old.lastAt = Math.max(old.lastAt ?? 0, f.lastAt ?? 0) || null;
      else list.push({ cli: f.cli, lastAt: f.lastAt });
      touches.set(c.path, list);
    }
    // A worktree needs its main checkout in the list (that is the row it is grouped under).
    for (const c of [...byPath.values()]) {
      if (c.kind === 'worktree' && c.mainPath && !byPath.has(c.mainPath)) {
        const m = await classifyPath(c.mainPath).catch(() => null);
        if (m && m.kind === 'repo') byPath.set(m.path, m);
      }
    }
    if (this.stopNow()) return;

    // Save (one transaction): upsert what was seen, keep facts of unchanged folders; drop what vanished only after a COMPLETE pass.
    const now = this.d.now();
    const up = this.d.db.prepare(`INSERT INTO found_folders (path, kind, main_path, branch, clis, seen_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET kind = excluded.kind, main_path = excluded.main_path, branch = excluded.branch, clis = excluded.clis, seen_at = excluded.seen_at`);
    this.d.db.transaction(() => {
      for (const c of byPath.values()) up.run(c.path, c.kind, c.mainPath, c.branch, JSON.stringify(touches.get(c.path) ?? []), now);
      if (!tree.partial) this.d.db.prepare('DELETE FROM found_folders WHERE seen_at < ?').run(now);
    })();
    const finished = this.d.now();
    this.status = { ...this.status, finishedAt: finished };
    try {
      this.d.db.prepare("INSERT INTO settings (key, value) VALUES ('found:scan', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(JSON.stringify({ startedAt: t0, finishedAt: finished, dirsListed: tree.dirsListed, partial: tree.partial, skippedHuge: tree.skippedHuge }));
    } catch (err) { this.d.log('found folders: could not save the last-scan row', err); }
    await this.queueCards();
  }

  private cliPathOk(f: CliFolder, exclude: (name: string, full: string) => boolean): boolean {
    const p = f.path;
    if (!isAbsolute(p) || p === this.home || underPath(this.home, p) || this.isScratch(p)) return false;
    const rel = underPath(p, this.home) ? p.slice(this.home.length + 1) : p;
    return !(exclude('\0', p) || rel.split(sep).some((seg) => seg.length > 0 && exclude(seg, '\0')));
  }

  // ---------- cards ----------

  private async sigOf(path: string): Promise<string> {
    const m = async (p: string): Promise<number> => { try { return Math.round((await stat(p)).mtimeMs); } catch { return 0; } };
    return `${await m(path)}:${await m(join(path, '.git', 'HEAD'))}:${await m(join(path, '.git', 'index'))}`;
  }

  /** Queue the folders whose card is missing, a day old or whose signature moved (a worktree with a known main repo gets no card of its own). */
  private async queueCards(): Promise<void> {
    const rows = this.d.db.prepare('SELECT path, kind, main_path, sig, read_at FROM found_folders').all() as Array<Pick<Row, 'path' | 'kind' | 'main_path' | 'sig' | 'read_at'>>;
    const paths = new Set(rows.map((r) => r.path));
    const now = this.d.now();
    const want: string[] = [];
    for (const r of rows) {
      if (r.kind === 'worktree' && r.main_path && paths.has(r.main_path)) continue;
      if (r.read_at === null || now - r.read_at >= F.cards.maxAgeMs || r.sig !== await this.sigOf(r.path)) want.push(r.path);
      if (this.stopNow()) return;
    }
    this.queue = want;
    this.startCards();
  }

  private startCards(): void {
    if (this.cards || this.stopped) return;
    this.cards = this.pumpCards().finally(() => { this.cards = null; });
  }

  private async pumpCards(): Promise<void> {
    const read = this.d.read ?? readCardFacts;
    const save = this.d.db.prepare('UPDATE found_folders SET facts = ?, sig = ?, read_at = ? WHERE path = ?');
    while (this.queue.length > 0 && !this.stopNow()) {
      const batch = this.queue.splice(0, F.cards.perTick);
      this.inFlight = batch.length;
      await Promise.all(batch.map(async (path) => {
        try {
          const sig = await this.sigOf(path);
          const facts = await read(path, this.run);
          save.run(JSON.stringify(facts), sig, this.d.now(), path);
        } catch (err) { this.d.log(`found folders: ${path} failed`, err); }
      }));
      this.inFlight = 0;
      if (this.queue.length > 0) await sleep(this.d.tickMs ?? F.cards.tickMs);
    }
    this.inFlight = 0;
  }

  // ---------- the list ----------

  private compose(): FoundListResult {
    const now = this.d.now();
    const rows = this.d.db.prepare('SELECT path, kind, main_path, branch, facts, clis, read_at FROM found_folders').all() as Row[];
    const ignores = this.d.db.prepare('SELECT path, scope FROM found_ignores').all() as Array<{ path: string; scope: 'folder' | 'parent' }>;
    const real = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
    const projects = this.d.projects.list({ includeArchived: true }).filter((p) => !p.quick);
    const projectPaths = new Map<string, Project>();
    for (const p of projects) { projectPaths.set(p.path, p); projectPaths.set(real(p.path), p); }
    const ignored = (path: string): boolean => ignores.some((i) => (i.scope === 'folder' ? i.path === path : underPath(path, i.path) && path !== i.path));

    const byPath = new Map(rows.map((r) => [r.path, r]));
    const kids = new Map<string, Row[]>();
    const tops: Row[] = [];
    for (const r of rows) {
      if (r.kind === 'worktree' && r.main_path && byPath.has(r.main_path)) { const l = kids.get(r.main_path) ?? []; l.push(r); kids.set(r.main_path, l); } else tops.push(r);
    }
    const parse = <T,>(s: string | null, fallback: T): T => { if (s === null) return fallback; try { return JSON.parse(s) as T; } catch { return fallback; } };

    // Remotes of existing projects (their cached cards) for the duplicate flag.
    const remotes = new Map<string, FoundDuplicate[]>();
    const addRemote = (remote: string | null, d: FoundDuplicate): void => { if (!remote) return; const l = remotes.get(remote) ?? []; l.push(d); remotes.set(remote, l); };
    try {
      const cached = this.d.db.prepare('SELECT project_id, path, facts FROM project_cards').all() as Array<{ project_id: string; path: string; facts: string }>;
      const byId = new Map(projects.map((p) => [p.id, p]));
      for (const c of cached) { const p = byId.get(c.project_id); if (p) addRemote(parse<CardFacts | null>(c.facts, null)?.remote ?? null, { path: p.path, projectName: p.name }); }
    } catch (err) { this.d.log('found folders: project remotes unreadable', err); }

    interface Built { row: Row; facts: CardFacts | null; clis: Touch[]; hidden: boolean; isProject: boolean }
    const built: Built[] = tops.map((row) => ({
      row, facts: parse<CardFacts | null>(row.facts, null), clis: parse<Touch[]>(row.clis, []),
      hidden: ignored(row.path), isProject: projectPaths.has(row.path),
    }));
    for (const b of built) if (!b.isProject && !b.hidden) addRemote(b.facts?.remote ?? null, { path: b.row.path, projectName: null });

    const folders: FoundFolder[] = [];
    let hiddenCount = 0;
    for (const b of built) {
      if (b.isProject) continue; // already a project: it and its worktrees are not offered again
      if (b.hidden) { hiddenCount++; continue; }
      const wts = (kids.get(b.row.path) ?? []).map((w) => {
        const t = parse<Touch[]>(w.clis, []);
        return { path: w.path, branch: w.branch, lastAt: t.reduce<number | null>((a, x) => (x.lastAt !== null && (a === null || x.lastAt > a) ? x.lastAt : a), null), touches: t };
      }).sort((a, c) => (c.lastAt ?? 0) - (a.lastAt ?? 0) || a.path.localeCompare(c.path));
      const clis = new Map<FoundCli, number | null>();
      for (const t of [...b.clis, ...wts.flatMap((w) => w.touches)]) clis.set(t.cli, Math.max(clis.get(t.cli) ?? 0, t.lastAt ?? 0) || null);
      const cliList = [...clis.entries()].map(([cli, lastAt]) => ({ cli, lastAt })).sort((a, c) => (c.lastAt ?? 0) - (a.lastAt ?? 0) || a.cli.localeCompare(c.cli));
      const cliAt = cliList.reduce<number | null>((a, x) => (x.lastAt !== null && (a === null || x.lastAt > a) ? x.lastAt : a), null);
      const card = composeCard({ id: b.row.path }, b.facts, { chats: 0, lastChatAt: cliAt }, b.row.read_at, now);
      const own = b.facts ? Math.max(b.facts.lastCommitAt ?? 0, b.facts.lastFileAt ?? 0) || null : null;
      const at = Math.max(own ?? 0, cliAt ?? 0) || null;
      const source: FoundFolder['lastActivitySource'] = at === null ? null : cliAt !== null && cliAt >= (own ?? 0) ? 'cli' : b.facts && (b.facts.lastCommitAt ?? 0) >= (b.facts.lastFileAt ?? 0) ? 'commit' : 'file';
      const dup = b.facts?.remote ? (remotes.get(b.facts.remote) ?? []).filter((x) => x.path !== b.row.path && !wts.some((w) => w.path === x.path)) : [];
      const state = cardState(at, now);
      folders.push({
        path: b.row.path, kind: b.facts ? (b.facts.git ? 'repo' : 'folder') : b.row.kind === 'folder' ? 'folder' : 'repo',
        card: { ...card, lastActivityAt: at, lastActivitySource: source === 'cli' ? 'chat' : source, state, suggestArchive: false },
        clis: cliList, lastActivityAt: at, lastActivitySource: source, state,
        worktrees: wts.slice(0, F.maxWorktreesListed).map(({ path, branch, lastAt }) => ({ path, branch, lastAt })),
        duplicates: dup.slice(0, 5),
      });
    }
    folders.sort((a, c) => (c.lastActivityAt ?? -1) - (a.lastActivityAt ?? -1) || a.path.localeCompare(c.path));
    const row = this.d.labs.row(F.labId);
    const cap = row && row.state === 'limited' ? labCap(row) : null;
    const shown = folders.slice(0, cap ?? F.maxListed);
    const reading = this.queue.length + this.inFlight;
    return { enabled: true, cap, folders: shown, ignored: hiddenCount, scan: { ...this.status, reading } };
  }
}
