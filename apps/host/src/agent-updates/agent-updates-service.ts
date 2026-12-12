import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, chmod, copyFile, mkdir, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { AGENT_UPDATES, CLAUDE_CLI, CODEX_CLI, ENV_CLAUDE_PATH, GEMINI_CLI, GROK_CLI, OPENCODE_CLI, UPDATE_CENTRE, type UpdatableAgentId } from '@idx/protocol/config';
import { ACP_UPDATE_MANUAL } from '@idx/protocol/config-acp-agents';
import type { AgentInventoryRow, AgentUpdateRow, AgentUpdatesState } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveCli, type CliSpec, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';
import { currentVersion, runningVersionState, trailAfterRead, type RunningVersionState, type StartedWith, type VersionTrail } from './running-version.js';

/**
 * IDX-1113: the agents' own updates, for the update centre. For each agent IDX can reach it reads the installed version (`--version`) and the
 * newest one from the vendor (a read-only page or `grok update --check`), and lists the agents that are behind. `run` then uses each agent's OWN
 * documented update command, one after the other, with nothing connected to its input (so nothing can ask for a password or a choice) and never
 * with elevated rights: an agent installed where that would be needed is shown with the command for the person to run. Each result is kept in
 * `agent_updates` (local only) and the version is read again afterwards: an update that did not change the version counts as failed.
 */

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; error?: string | undefined }
export type Runner = (file: string, args: readonly string[], timeoutMs: number, extraEnv?: Record<string, string>) => Promise<RunResult>;

/** One run of a command with stdin closed. A login shell's PATH is used, plus the binary's own folder (npm sits beside node). */
export const realRunner: Runner = (file, args, timeoutMs, extra) => loginEnvReady().then(() => new Promise<RunResult>((resolve) => {
  const env = { ...process.env, ...(extra ?? {}), NO_COLOR: '1', NO_UPDATE_NOTIFIER: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
  delete (env as Record<string, string | undefined>).SUDO_ASKPASS;
  const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env, maxBuffer: AGENT_UPDATES.maxBufferBytes }, (err, stdout, stderr) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), stderr: String(stderr), timedOut: e?.killed === true, ...(e && typeof e.code !== 'number' ? { error: e.message } : {}) });
  });
  child.stdin?.end();
}));

const realFetchText = async (url: string): Promise<string | undefined> => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(AGENT_UPDATES.fetchTimeoutMs), headers: { accept: 'application/json, text/plain' } });
    return r.ok ? await r.text() : undefined;
  } catch { return undefined; }
};

/** IDX-1706: the few file operations a backup and an Undo need (a fake in tests; the real one is below). Copies are private to the person (0700 folders, 0600 files, 0700 programs). */
export interface BackupFs {
  mkdir(dir: string, mode: number): Promise<void>;
  copy(from: string, to: string, mode: number): Promise<void>;
  write(path: string, text: string, mode: number): Promise<void>;
  read(path: string): Promise<string | undefined>;
  exists(path: string): Promise<boolean>;
  list(dir: string): Promise<string[]>;
  /** The real path (symlinks resolved) of something that exists. */
  realpath(path: string): Promise<string>;
  /** Put a copy in place of a program: written beside it, then renamed over it, then made runnable. */
  restore(from: string, to: string): Promise<void>;
}
export const realBackupFs: BackupFs = {
  mkdir: async (d, mode) => { await mkdir(d, { recursive: true, mode }); await chmod(d, mode); },
  copy: async (a, b, mode) => { await copyFile(a, b); await chmod(b, mode); },
  write: (p, t, mode) => writeFile(p, t, { encoding: 'utf8', mode }),
  read: async (p) => { try { return await readFile(p, 'utf8'); } catch { return undefined; } },
  exists: async (p) => { try { await access(p); return true; } catch { return false; } },
  list: async (d) => { try { return await readdir(d); } catch { return []; } },
  realpath: (p) => realpath(p),
  restore: async (from, to) => { const tmp = `${to}.idx-restore`; await copyFile(from, tmp); await chmod(tmp, 0o755); await rename(tmp, to); },
};

/** What a major upgrade saved before it ran (`manifest.json` in its backup folder). */
/** Information only: nothing in it is ever used as a path or run. */
interface BackupManifest { agent: string; at: number; version: string; configs: string[] }

export type InstallMethod = 'npm' | 'brew' | 'own' | 'system';

/** How an agent was installed, read from where its file really lives. */
export function installMethodOf(realPath: string): InstallMethod {
  if (realPath.includes('/node_modules/')) return 'npm';
  if (realPath.includes('/Cellar/') || realPath.includes('/Caskroom/') || realPath.startsWith('/opt/homebrew/')) return 'brew';
  if (realPath.startsWith('/usr/bin/') || realPath.startsWith('/usr/lib/') || realPath.startsWith('/opt/') || realPath.startsWith('/snap/')) return 'system';
  return 'own';
}

/** `1.19.6`, `v0.70.0`, `2.1.322 (Claude Code)` → the first dotted number; undefined when there is none. */
export const parseVersion = (text: string): string | undefined => /\d+\.\d+\.\d+(?:[-+][\w.]+)?/.exec(text)?.[0];

/** Numeric compare of the dotted part. Positive when `a` is newer than `b`. Pre-release tags are ignored (a release beats its own rc, not the other way round). */
export function compareVersions(a: string, b: string): number {
  const nums = (v: string): number[] => (/^v?(\d+(?:\.\d+)*)/.exec(v)?.[1] ?? '0').split('.').map(Number);
  const x = nums(a); const y = nums(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d; }
  const pre = (v: string): boolean => /^v?\d+(?:\.\d+)*-/.test(v);
  return pre(a) === pre(b) ? 0 : pre(a) ? -1 : 1;
}
const major = (v: string): number => Number(/^v?(\d+)/.exec(v)?.[1] ?? 0);

/** What to do for one agent that is behind. */
export type Plan = { kind: 'run'; file: string; args: string[]; command: string; /** IDX-1706: a new major version: copy the program and the settings aside first, offer Undo after. */ major?: true } | { kind: 'show'; command: string; why: string };

interface Found { path: string; realPath: string; method: InstallMethod; installed: string }
interface Latest { version: string | undefined }

interface Spec {
  id: UpdatableAgentId;
  cli: CliSpec;
  /** The newest version the vendor publishes, or undefined (offline, unreadable). */
  latest(d: Env, found: Found): Promise<Latest>;
  /** What to run (or show) to update this install. */
  plan(d: Env, found: Found, latest: string): Plan;
  /** Only an install that replaces files in place can break a chat that is using it; the agent's own updaters swap files safely. */
  replacesInPlace?: (found: Found) => boolean;
}
interface Env { run: Runner; fetchText: (url: string) => Promise<string | undefined>; home: string; writable: (dir: string) => Promise<boolean>; claudeChannel: () => Promise<'latest' | 'stable'>; npmVersion: (url: string) => Promise<string | undefined> }

const npmBin = (found: Found): string => join(dirname(found.path), 'npm');
const show = (command: string, why: string): Plan => ({ kind: 'show', command, why });
const own = (found: Found, args: string[], command: string): Plan => ({ kind: 'run', file: found.path, args, command });

const SPECS: Spec[] = [
  {
    id: 'claude',
    cli: { binaryName: CLAUDE_CLI.binaryName, envPath: ENV_CLAUDE_PATH, candidateDirs: CLAUDE_CLI.candidateDirs },
    latest: async (d) => {
      const url = (await d.claudeChannel()) === 'stable' ? AGENT_UPDATES.sources.claude.stable : AGENT_UPDATES.sources.claude.latest;
      const t = await d.fetchText(url);
      return { version: t ? parseVersion(t) : undefined };
    },
    plan: (d, f) => f.method === 'system' ? show('sudo apt update && sudo apt upgrade claude-code', AGENT_UPDATES.why.needsPassword) : own(f, ['update'], AGENT_UPDATES.commands.claude),
  },
  {
    id: 'codex',
    cli: { binaryName: CODEX_CLI.binaryNames[0]!, envPath: CODEX_CLI.envPath, candidateDirs: CODEX_CLI.candidateDirs },
    latest: async (d) => ({ version: await d.npmVersion(AGENT_UPDATES.sources.codex.npm) }),
    // Only the npm install is run: Codex's own update line is a downloaded script, which IDX shows instead of running.
    plan: (d, f) => f.method === 'npm' ? { kind: 'run', file: npmBin(f), args: ['install', '-g', '@openai/codex@latest'], command: AGENT_UPDATES.commands.codexNpm } : show(AGENT_UPDATES.commands.codexOwn, AGENT_UPDATES.why.unknownInstall),
    replacesInPlace: (f) => f.method === 'npm',
  },
  {
    id: 'gemini',
    cli: { binaryName: GEMINI_CLI.binaryName, envPath: GEMINI_CLI.envPath, candidateDirs: GEMINI_CLI.candidateDirs },
    latest: async (d) => ({ version: await d.npmVersion(AGENT_UPDATES.sources.gemini.npm) }),
    plan: (d, f) => f.method === 'npm' ? { kind: 'run', file: npmBin(f), args: ['install', '-g', '@google/gemini-cli@latest'], command: AGENT_UPDATES.commands.geminiNpm }
      : f.method === 'brew' ? { kind: 'run', file: join(dirname(f.path), 'brew'), args: ['upgrade', 'gemini-cli'], command: AGENT_UPDATES.commands.geminiBrew }
      : show(AGENT_UPDATES.commands.geminiNpm, AGENT_UPDATES.why.unknownInstall),
    replacesInPlace: () => true,
  },
  {
    id: 'opencode',
    cli: { binaryName: OPENCODE_CLI.binaryNames[0]!, envPath: OPENCODE_CLI.envPath, candidateDirs: OPENCODE_CLI.candidateDirs },
    latest: async (d) => ({ version: await d.npmVersion(AGENT_UPDATES.sources.opencode.npm) }),
    // `opencode upgrade` picks the install method itself; a new major version needs `--major` and is run with a backup and Undo (IDX-1706).
    plan: (d, f, latest) => major(latest) > major(f.installed) ? { ...own(f, ['upgrade', '--major'], AGENT_UPDATES.commands.opencodeMajor), major: true } : own(f, ['upgrade'], AGENT_UPDATES.commands.opencode),
  },
  {
    id: 'grok',
    cli: { binaryName: GROK_CLI.binaryName, envPath: GROK_CLI.envPath, candidateDirs: GROK_CLI.candidateDirs },
    latest: async (d, f) => {
      const r = await d.run(f.path, ['update', '--check', '--json'], AGENT_UPDATES.versionTimeoutMs * 2);
      try {
        const j = JSON.parse(r.stdout.trim().split('\n').pop() ?? '') as { latestVersion?: unknown; updateAvailable?: unknown };
        return { version: j.updateAvailable === true && typeof j.latestVersion === 'string' ? j.latestVersion : f.installed };
      } catch { return { version: undefined }; }
    },
    plan: (d, f) => own(f, ['update'], AGENT_UPDATES.commands.grok),
  },
];

export interface AgentUpdatesDeps {
  db: Db;
  now: () => number;
  log: Log;
  changed: (state: AgentUpdatesState) => void;
  /** Agent ids (the chat kinds) that have a chat working right now. */
  busy?: (() => ReadonlySet<string>) | undefined;
  /** Ticket 1387: an agent the person switched off is never checked for updates. */
  off?: ((id: string) => boolean) | undefined;
  /** IDX-1706: where the copies made before a major upgrade are kept (never deleted by the app). */
  backupDir?: string | undefined;
  files?: BackupFs | undefined;
  home?: string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  platform?: string | undefined;
  io?: ResolverIo | undefined;
  run?: Runner | undefined;
  fetchText?: ((url: string) => Promise<string | undefined>) | undefined;
  realpath?: ((p: string) => Promise<string>) | undefined;
  writable?: ((dir: string) => Promise<boolean>) | undefined;
  claudeChannel?: (() => Promise<'latest' | 'stable'>) | undefined;
  /** Off for tests: no timers. */
  schedule?: boolean | undefined;
  /**
   * A throwaway copy. When set, version and update run only under this folder.
   * The machine's own agents are not looked up and nothing is fetched.
   */
  prefix?: { root: string; id: UpdatableAgentId; name: string } | undefined;
}

type RowState = AgentUpdateRow;

export class AgentUpdatesService {
  private rows: RowState[] = [];
  private checkedAt: number | null = null;
  private running = false;
  private done = 0;
  private total = 0;
  private current: string | null = null;
  private checking: Promise<void> | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly env: Env;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly runner: Runner;
  private readonly found = new Map<string, Found>();
  /** IDX-1567: every version the host read per agent, for "this chat started on an older one". */
  private readonly trails = new Map<string, VersionTrail>();
  private readonly latestCache = new Map<string, { at: number; version: string | undefined }>();

  constructor(private readonly deps: AgentUpdatesDeps) {
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.runner = deps.run ?? realRunner;
    const fetchText = deps.fetchText ?? realFetchText;
    this.env = {
      run: this.runner, fetchText, home: this.home,
      writable: deps.writable ?? (async (dir) => { try { await access(dir, constants.W_OK); return true; } catch { return false; } }),
      claudeChannel: deps.claudeChannel ?? (async () => {
        try {
          const j = JSON.parse(await readFile(join(this.home, '.claude', 'settings.json'), 'utf8')) as { autoUpdatesChannel?: unknown };
          return j.autoUpdatesChannel === 'stable' ? 'stable' : 'latest';
        } catch { return 'latest'; }
      }),
      npmVersion: async (url) => {
        const t = await fetchText(url);
        try { const v = (JSON.parse(t ?? '') as { version?: unknown }).version; return typeof v === 'string' ? v : undefined; } catch { return undefined; }
      },
    };
  }

  start(): void {
    if (this.deps.schedule === false) return;
    const first = setTimeout(() => { void this.check().catch(() => undefined); }, AGENT_UPDATES.firstCheckMs);
    first.unref();
    this.timer = setInterval(() => { void this.check().catch(() => undefined); }, AGENT_UPDATES.recheckMs);
    this.timer.unref();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); }

  state(): AgentUpdatesState {
    return { rows: this.rows.map((r) => ({ ...r })), running: this.running, done: this.done, total: this.total, current: this.current, checkedAt: this.checkedAt };
  }
  private emit(): void { this.deps.changed(this.state()); }

  /** What is behind, from the last look. `fresh` looks again (not while a run is going on). */
  async get(opts: { fresh?: boolean | undefined } = {}): Promise<AgentUpdatesState> {
    if (this.checkedAt === null || (opts.fresh === true && !this.running)) await this.check();
    return this.state();
  }

  /** Look up every agent's installed and newest version. Reads only: nothing is installed. A run in progress keeps its rows. */
  check(): Promise<void> {
    if (this.running) return Promise.resolve();
    this.checking ??= this.doCheck().finally(() => { this.checking = null; });
    return this.checking;
  }

  private specs(): Spec[] {
    const prefix = this.deps.prefix;
    if (!prefix) return SPECS.filter((s) => this.deps.off?.(s.id) !== true);
    return [{
      id: prefix.id,
      cli: { binaryName: prefix.id, envPath: '', candidateDirs: [] },
      latest: async () => ({ version: undefined }),
      plan: (_d, found) => ({ kind: 'run', file: found.path, args: ['update'], command: `${prefix.id} update` }),
    }];
  }

  private async doCheck(): Promise<void> {
    const results = await Promise.all(this.specs().map((s) => this.look(s).catch((err) => { this.deps.log(`agent update check failed for ${s.id}`, err); return null; })));
    if (this.running) return;
    this.rows = results.filter((r): r is RowState => r !== null);
    this.checkedAt = this.deps.now();
    this.emit();
  }

  private setFound(id: string, found: Found): void {
    this.found.set(id, found);
    this.trails.set(id, trailAfterRead(this.trails.get(id), found.installed, this.deps.now()));
  }

  /** IDX-1567: the installed version the host last read for an agent (undefined = never read). A chat records it when its process starts. */
  installedVersion(id: string): string | undefined { return currentVersion(this.trails.get(id)); }

  /** IDX-1567: a running chat's started version against what is installed now. Unknown (both null) for an agent switched off or never read. */
  runningVersion(id: string, started: StartedWith | undefined): RunningVersionState {
    if (this.deps.off?.(id) === true) return { started: null, newer: null };
    return runningVersionState(this.trails.get(id), started);
  }

  private async locate(spec: Spec): Promise<Found | undefined> {
    if (this.deps.prefix) {
      const path = join(this.deps.prefix.root, 'bin', spec.id);
      try { await access(path, constants.X_OK); } catch { return undefined; }
      const v = await this.runner(path, ['--version'], AGENT_UPDATES.versionTimeoutMs);
      const installed = v.code === 0 ? parseVersion(v.stdout) : undefined;
      if (!installed) return undefined;
      return { path, realPath: path, method: 'own', installed };
    }
    const r = await resolveCli({ home: this.home, env: this.deps.env ?? process.env, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, spec.cli);
    if (!r.found) return undefined;
    const real = await (this.deps.realpath ?? realpath)(r.path).catch(() => r.path);
    const v = await this.runner(r.path, ['--version'], AGENT_UPDATES.versionTimeoutMs);
    const installed = v.code === 0 ? parseVersion(v.stdout) : undefined;
    if (!installed) return undefined;
    return { path: r.path, realPath: real, method: installMethodOf(real), installed };
  }

  private async newest(spec: Spec, found: Found): Promise<string | undefined> {
    const cached = this.latestCache.get(spec.id);
    if (cached && this.deps.now() - cached.at < AGENT_UPDATES.latestTtlMs) return cached.version;
    if (this.deps.prefix) {
      let version: string | undefined;
      try { version = parseVersion(await readFile(join(this.deps.prefix.root, 'latest.txt'), 'utf8')); } catch { version = undefined; }
      this.latestCache.set(spec.id, { at: this.deps.now(), version });
      return version;
    }
    const { version } = await spec.latest(this.env, found);
    this.latestCache.set(spec.id, { at: this.deps.now(), version });
    return version;
  }

  private async look(spec: Spec): Promise<RowState | null> {
    const found = await this.locate(spec);
    if (!found) return null;
    this.setFound(spec.id, found);
    const latest = await this.newest(spec, found);
    if (!latest || compareVersions(latest, found.installed) <= 0) return null;
    const name = AGENT_UPDATES.names[spec.id];
    let plan = spec.plan(this.env, found, latest);
    // An install in a folder the person cannot write to would need a password: show the command instead of trying.
    if (plan.kind === 'run' && !(await this.env.writable(dirname(found.realPath)))) plan = show(plan.command, AGENT_UPDATES.why.needsPassword);
    const base = { id: spec.id, name, installed: found.installed, available: latest };
    if (plan.kind === 'run' && plan.major) return { ...base, mode: 'auto', status: 'ready', command: plan.command, major: true };
    if (plan.kind === 'show') return { ...base, mode: 'manual', status: 'ready', command: plan.command, why: plan.why };
    return { ...base, mode: 'auto', status: 'ready', command: plan.command };
  }

  /** Start the agents' updates (the named ones, or every automatic one). Answers at once; the run goes on in the background. */
  async run(opts: { ids?: readonly string[] | undefined } = {}): Promise<AgentUpdatesState> {
    if (this.running) return this.state();
    if (this.checkedAt === null) await this.check();
    const want = new Set(opts.ids ?? this.rows.map((r) => r.id));
    const todo = this.rows.filter((r) => r.mode === 'auto' && want.has(r.id) && (r.status === 'ready' || r.status === 'failed' || r.status === 'blocked'));
    if (todo.length === 0) return this.state();
    this.running = true; this.done = 0; this.total = todo.length; this.current = null;
    for (const r of todo) { delete r.error; r.status = 'ready'; }
    this.emit();
    void this.runAll(todo.map((r) => r.id)).catch((err) => this.deps.log('agent updates run crashed', err));
    return this.state();
  }

  private async runAll(ids: string[]): Promise<void> {
    for (const id of ids) {
      const row = this.rows.find((r) => r.id === id);
      const spec = this.specs().find((s) => s.id === id);
      const found = this.found.get(id);
      if (!row || !spec || !found) { this.done += 1; continue; }
      await this.runOne(row, spec, found);
      this.done += 1;
      this.emit();
    }
    this.running = false; this.current = null;
    this.emit();
  }

  private async runOne(row: RowState, spec: Spec, found: Found): Promise<void> {
    const plan = spec.plan(this.env, found, row.available);
    if (plan.kind !== 'run') { row.status = 'failed'; row.error = plan.why; return; }
    if (spec.replacesInPlace?.(found) && this.deps.busy?.().has(spec.id)) { row.status = 'blocked'; row.error = AGENT_UPDATES.why.chatWorking; return; }
    row.status = 'updating'; this.current = row.name; this.emit();
    if (plan.major) {
      // IDX-1706: the old program and its settings are copied aside first; if that fails nothing is changed.
      try { await this.backUp(spec.id, found); row.undoable = true; } catch (err) { this.deps.log('agent backup failed', err); return this.fail(row, AGENT_UPDATES.major.backupFailed); }
    }
    const r = await this.runner(plan.file, plan.args, AGENT_UPDATES.runTimeoutMs);
    if (r.code !== 0) return this.fail(row, r.timedOut ? AGENT_UPDATES.failed.timedOut : r.code === null && r.error ? AGENT_UPDATES.failed.notStarted : lastLine(r.stderr) ?? lastLine(r.stdout) ?? AGENT_UPDATES.failed.generic);
    // Proof, not a claim: read the version again.
    const v = await this.runner(found.path, ['--version'], AGENT_UPDATES.versionTimeoutMs);
    const now = v.code === 0 ? parseVersion(v.stdout) : undefined;
    if (!now || compareVersions(now, found.installed) <= 0) return this.fail(row, AGENT_UPDATES.failed.sameVersion);
    row.status = 'updated'; row.installed = now; delete row.error;
    this.latestCache.delete(spec.id);
    this.setFound(spec.id, { ...found, installed: now });
    this.record('updated', row.id, found.installed, now, UPDATE_CENTRE.log.updated(row.name, found.installed, now));
  }

  private get files(): BackupFs { return this.deps.files ?? realBackupFs; }
  private backupBase(): string { return this.deps.backupDir ?? join(this.home, '.idx-agent-backups'); }

  /** The folder for one agent's copies, created private, and proven to sit inside the backup root (realpath + prefix). Only a known agent id is accepted. */
  private async agentBackupRoot(id: string): Promise<string> {
    if (!(AGENT_UPDATES.ids as readonly string[]).includes(id) && this.deps.prefix?.id !== id) throw new Error('unknown agent');
    const base = this.backupBase();
    await this.files.mkdir(base, 0o700);
    const dir = join(base, id);
    await this.files.mkdir(dir, 0o700);
    const realBase = await this.files.realpath(base);
    const realDir = await this.files.realpath(dir);
    if (!realDir.startsWith(realBase + sep)) throw new Error('backup folder outside the backup root');
    return realDir;
  }

  /** Copy the program (and the agent's settings files, when it has any) into a new private folder. Kept for good. */
  private async backUp(id: string, found: Found): Promise<void> {
    const at = this.deps.now();
    const root = await this.agentBackupRoot(id);
    const dir = join(root, String(at));
    await this.files.mkdir(dir, 0o700);
    await this.files.copy(found.realPath, join(dir, 'program'), 0o700);
    const configs: string[] = [];
    for (const rel of AGENT_UPDATES.major.configFiles[id] ?? []) {
      const from = join(this.home, rel);
      if (!(await this.files.exists(from))) continue;
      await this.files.copy(from, join(dir, `config-${configs.length}-${rel.split('/').pop()}`), 0o600);
      configs.push(rel);
    }
    const manifest: BackupManifest = { agent: id, at, version: found.installed, configs };
    await this.files.write(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 0o600);
  }

  /** The newest backup folder that has a manifest. The program path is built from the trusted root and the folder's own number, never read from the manifest. */
  private async latestBackup(id: string): Promise<{ binary: string } | undefined> {
    const root = await this.agentBackupRoot(id);
    const names = (await this.files.list(root)).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a));
    for (const n of names) {
      if (!(await this.files.exists(join(root, n, 'manifest.json')))) continue;
      const binary = join(root, n, 'program');
      if (await this.files.exists(binary)) return { binary };
    }
    return undefined;
  }

  /** IDX-1706: put the copied program back onto the agent's own program (the one IDX found itself), then read its version to prove it. The copies stay where they are. */
  async undo(id: string): Promise<AgentUpdatesState> {
    if (this.running) return this.state();
    const row = this.rows.find((r) => r.id === id);
    const fail = (why: string): AgentUpdatesState => { if (row) { row.status = 'failed'; row.error = AGENT_UPDATES.major.undoFailed(why); } this.emit(); return this.state(); };
    const spec = this.specs().find((x) => x.id === id);
    if (!spec) return fail(AGENT_UPDATES.major.unknownAgent);
    const name = row?.name ?? AGENT_UPDATES.names[id as UpdatableAgentId] ?? id;
    let found = this.found.get(id);
    if (!found) found = await this.locate(spec).catch(() => undefined);
    if (!found) return fail(AGENT_UPDATES.major.notFound);
    let backup: { binary: string } | undefined;
    try { backup = await this.latestBackup(id); } catch (err) { this.deps.log('agent undo refused', err); return fail(AGENT_UPDATES.major.noBackup); }
    if (!backup) return fail(AGENT_UPDATES.major.noBackup);
    try { await this.files.restore(backup.binary, found.realPath); } catch (err) { this.deps.log('agent undo failed', err); return fail(lastLine(err instanceof Error ? err.message : String(err)) ?? AGENT_UPDATES.failed.generic); }
    const v = await this.runner(found.path, ['--version'], AGENT_UPDATES.versionTimeoutMs);
    const now = v.code === 0 ? parseVersion(v.stdout) : undefined;
    if (!now) return fail(AGENT_UPDATES.failed.notStarted);
    this.setFound(id, { ...found, installed: now });
    this.latestCache.delete(id);
    this.record('updated', id, row?.installed ?? null, now, AGENT_UPDATES.major.undone(name, now));
    this.checkedAt = null;
    await this.check();
    this.emit();
    return this.state();
  }

  private fail(row: RowState, why: string): void {
    row.status = 'failed'; row.error = why;
    this.record('failed', row.id, row.installed, null, UPDATE_CENTRE.log.failed(row.name, why));
  }

  /** The history line. A write that fails is logged and dropped: history must never break an update. */
  private record(kind: 'updated' | 'failed', agent: string, from: string | null, to: string | null, detail: string): void {
    try {
      this.deps.db.prepare('INSERT INTO agent_updates (ts, agent, kind, from_version, to_version, detail) VALUES (?, ?, ?, ?, ?, ?)').run(this.deps.now(), agent, kind, from, to, detail);
    } catch (err) { this.deps.log('agent update history write failed', err); }
    this.deps.log(detail);
  }

  /** Installed against newest, including agents that are already current and agents with no update command. */
  async inventory(): Promise<AgentInventoryRow[]> {
    const rows: AgentInventoryRow[] = [];
    for (const spec of this.specs()) {
      const found = await this.locate(spec).catch(() => undefined);
      let latest: string | null = null;
      let state: AgentInventoryRow['state'] = 'unknown';
      let command: string | undefined;
      let canUpdate = false;
      if (found) {
        this.setFound(spec.id, found);
        latest = await this.newest(spec, found).catch(() => undefined) ?? null;
        if (latest && compareVersions(latest, found.installed) > 0) {
          state = 'behind';
          const plan = spec.plan(this.env, found, latest);
          command = plan.command;
          canUpdate = plan.kind === 'run';
        } else if (latest) state = 'current';
      }
      const name = this.deps.prefix && this.deps.prefix.id === spec.id ? this.deps.prefix.name : AGENT_UPDATES.names[spec.id];
      rows.push({ id: spec.id, name, installed: found?.installed ?? null, latest, state, canUpdate, ...(command ? { command } : {}) });
    }
    if (!this.deps.prefix) {
      for (const m of ACP_UPDATE_MANUAL) rows.push({ id: m.id, name: m.name, installed: null, latest: null, state: 'unknown', canUpdate: false, why: m.why });
    }
    return rows;
  }

  /** The kept history, newest first. */
  history(limit: number = AGENT_UPDATES.historyRows): { ts: number; agent: string; kind: 'updated' | 'failed'; from: string | null; to: string | null; detail: string | null }[] {
    return (this.deps.db.prepare('SELECT ts, agent, kind, from_version AS "from", to_version AS "to", detail FROM agent_updates ORDER BY id DESC LIMIT ?').all(limit)) as never;
  }
}

/** The last non-empty line of a command's output, cut to a sentence-sized piece (the plain reason shown to the person). */
export function lastLine(text: string): string | undefined {
  const line = text.split('\n').map((l) => l.replace(/\u001b\[[0-9;]*m/g, '').trim()).filter(Boolean).pop();
  if (!line) return undefined;
  const max = AGENT_UPDATES.reasonChars;
  const cut = line.length > max ? `${line.slice(0, max - 3)}…` : line;
  return cut.replace(/[.!]+$/, '');
}
