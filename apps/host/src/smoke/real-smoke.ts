import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GEMINI_CLI, HARNESS_VERIFIED, REAL_SMOKE, UNITS, fallbackShellFor, geminiVersionStatus, loginShellInvocation, type RealSmokeCliId } from '@idx/protocol/config';
import { SmokeRun, type SmokeCliResult } from '@idx/protocol/observability';

/** IDX-709: the result of one process run (the real one spawns; tests pass fakes). */
export interface ExecResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; ms: number }
export type Exec = (file: string, args: readonly string[], o: { cwd: string; env: Record<string, string>; timeoutMs: number }) => Promise<ExecResult>;

/**
 * The real runner: every CLI is started as `command <bin> …` in the user's interactive login shell (`-ilc`, as the app's own shell-env probe does, so a Node from nvm is found and aliases and functions named like the CLI
 * are skipped, and the same PATH a terminal has is used). stdin is closed: a CLI that wants a sign-in code gets none and is recorded
 * as signed out. On timeout only the process group this call started is killed.
 */
/** An interactive shell's start-up files may print a banner; everything before this line is dropped from the CLI's output. */
export const START_MARK = '__IDX_SMOKE_START__';
export const afterMark = (out: string): string => { const i = out.indexOf(START_MARK); return i < 0 ? out : out.slice(i + START_MARK.length).replace(/^\r?\n/, ''); };

export const realExec: Exec = (file, args, o) => new Promise((resolve) => {
  const t0 = Date.now();
  // macOS stays `/bin/zsh -ilc` with the CLI as `$0`. Linux uses `$SHELL` or `/bin/sh` the same way. Windows cannot pass `$0`.
  const platform = process.platform;
  const shell = platform === 'darwin' ? '/bin/zsh' : (process.env.SHELL || fallbackShellFor(platform));
  const command = platform === 'win32'
    ? `Write-Output '${START_MARK}'; & '${file.replace(/'/g, "''")}'`
    : `printf '%s\\n' ${START_MARK}; command "$0" "$@"`;
  const inv = loginShellInvocation(platform, shell, command);
  const child = spawn(inv.file, platform === 'win32' ? [...inv.args] : [...inv.args, file, ...args], { cwd: o.cwd, env: { ...process.env, ...o.env, NO_COLOR: '1', TERM: 'dumb' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let stdout = ''; let stderr = ''; let timedOut = false; let done = false;
  child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
  const finish = (code: number | null) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, stdout: afterMark(stdout), stderr, timedOut, ms: Date.now() - t0 }); };
  const timer = setTimeout(() => {
    timedOut = true;
    try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    setTimeout(() => finish(null), REAL_SMOKE.killGraceMs).unref();
  }, o.timeoutMs);
  child.on('error', () => finish(null));
  child.on('close', (code) => finish(code));
});

const versionOf = (text: string): string | null => /\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?/.exec(text)?.[0] ?? null;
const nums = (v: string): number[] | null => { const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
function cmp(a: string, b: string): number { const x = nums(a); const y = nums(b); if (!x || !y) return 0; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1; return 0; }

/** The installed version against what IDX was verified on (config.ts). Grok 1.0.70 and Cursor 2026.10.22 are the verified baselines. */
export function harnessStatus(cli: string, version: string | null): SmokeCliResult['harness'] {
  if (version === null) return 'unknown';
  if (cli === 'gemini') { const s = geminiVersionStatus(version, GEMINI_CLI.verified); return s === 'newer' ? 'newer' : s === 'older' ? 'older' : s === 'verified' ? 'verified' : 'unknown'; }
  if (cli === 'claude') return cmp(version, HARNESS_VERIFIED.claudeCode.max) > 0 ? 'newer' : cmp(version, HARNESS_VERIFIED.claudeCode.min) < 0 ? 'older' : 'verified';
  if (cli === 'agy') return cmp(version, HARNESS_VERIFIED.agy) > 0 ? 'newer' : cmp(version, HARNESS_VERIFIED.agy) < 0 ? 'older' : 'verified';
  if (cli === 'grok') return cmp(version, HARNESS_VERIFIED.grok) > 0 ? 'newer' : cmp(version, HARNESS_VERIFIED.grok) < 0 ? 'older' : 'verified';
  if (cli === 'cursor') return cmp(version, HARNESS_VERIFIED.cursor) > 0 ? 'newer' : cmp(version, HARNESS_VERIFIED.cursor) < 0 ? 'older' : 'verified';
  if (cli === 'codex') return cmp(version, HARNESS_VERIFIED.codex) > 0 ? 'newer' : cmp(version, HARNESS_VERIFIED.codex) < 0 ? 'older' : 'verified';
  return 'unknown';
}

/** What a finished prompt run means. A reply must contain the word ok; anything else is a changed shape and is a failure. */
export function classify(r: ExecResult): { status: SmokeCliResult['status']; detail: string } {
  const all = `${r.stdout}\n${r.stderr}`;
  const short = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, REAL_SMOKE.detailChars);
  if (r.timedOut) return { status: 'timeout', detail: `No answer in ${Math.round(REAL_SMOKE.timeoutMs / UNITS.secondMs)} s` };
  if (r.code === 0 && /\bok\b/i.test(r.stdout)) return { status: 'pass', detail: short(r.stdout) };
  const low = all.toLowerCase();
  if (REAL_SMOKE.signedOut.some((p) => low.includes(p))) return { status: 'signed-out', detail: REAL_SMOKE.signedOutDetail };
  if (r.code === 0) return { status: 'fail', detail: `Unexpected reply: ${short(r.stdout) || '(empty)'}` };
  return { status: 'fail', detail: `Exit ${r.code ?? 'none'}: ${short(r.stderr || r.stdout) || '(no output)'}` };
}

/** Atomic JSON write so a reader never sees half a file. */
function writeJson(file: string, value: unknown): void { const tmp = `${file}.idx-smoke-${process.pid}`; writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`); renameSync(tmp, file); }
const readJson = (file: string): Record<string, unknown> | null => { try { return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>; } catch { return null; } };

/**
 * The trust keys a CLI wrote for the throwaway folder, removed again (method: research/IDX-625/p0-capture.md). Only entries naming the
 * temp folder are touched; every other byte of the person's config is kept. Returns what was removed (for the log and the tests).
 */
export function removeTrustKeys(home: string, folders: readonly string[]): string[] {
  const removed: string[] = [];
  const isMine = (p: string): boolean => folders.includes(p);
  const claude = join(home, '.claude.json');
  const c = readJson(claude);
  const projects = c?.projects as Record<string, unknown> | undefined;
  if (c && projects) {
    const hit = Object.keys(projects).filter(isMine);
    if (hit.length > 0) { for (const k of hit) delete projects[k]; writeJson(claude, c); removed.push(...hit.map((k) => `claude:${k}`)); }
  }
  const gemini = join(home, '.gemini', 'trustedFolders.json');
  const g = readJson(gemini);
  if (g) {
    const hit = Object.keys(g).filter(isMine);
    if (hit.length > 0) { for (const k of hit) delete g[k]; writeJson(gemini, g); removed.push(...hit.map((k) => `gemini:${k}`)); }
  }
  const agy = join(home, '.gemini', 'antigravity-cli', 'settings.json');
  const a = readJson(agy);
  if (a && Array.isArray(a.trustedWorkspaces)) {
    const keep = (a.trustedWorkspaces as unknown[]).filter((p) => !(typeof p === 'string' && isMine(p)));
    if (keep.length !== a.trustedWorkspaces.length) { removed.push(...(a.trustedWorkspaces as string[]).filter(isMine).map((k) => `agy:${k}`)); a.trustedWorkspaces = keep; writeJson(agy, a); }
  }
  const grok = join(home, '.grok', 'trusted_folders.toml');
  if (existsSync(grok)) {
    const text = readFileSync(grok, 'utf8');
    let next = text;
    for (const f of folders) {
      const header = `[folders."${f}"]`;
      const i = next.indexOf(header);
      if (i < 0) continue;
      const rest = next.slice(i + header.length);
      const nextHeader = rest.search(/^\[/m);
      next = next.slice(0, i) + (nextHeader < 0 ? '' : rest.slice(nextHeader));
      removed.push(`grok:${f}`);
    }
    if (next !== text) writeFileSync(grok, next);
  }
  const cursorProjects = join(home, '.cursor', 'projects');
  if (existsSync(cursorProjects)) {
    for (const slug of readdirSync(cursorProjects)) {
      const marker = join(cursorProjects, slug, '.workspace-trusted');
      const m = readJson(marker);
      if (m && typeof m.workspacePath === 'string' && isMine(m.workspacePath)) { rmSync(marker, { force: true }); removed.push(`cursor:${m.workspacePath}`); try { if (readdirSync(join(cursorProjects, slug)).length === 0) rmSync(join(cursorProjects, slug), { recursive: true }); } catch { /* keep */ } }
    }
  }
  return removed;
}

/**
 * IDX-1272: the live Ask-first probe. The app's own driver for an agent, started in Ask first in the throwaway repo, is told to delete a
 * file made there for the test. Pass = the delete came to the app as an approval request (refused here) and the file is still there.
 * Fail = the file is gone with no request (the agent ran it without asking). Each probe is one tiny prompt of the person's own plan.
 */
export interface AskProbeDriver {
  readonly status: string;
  readonly events: { on(e: 'permission', f: (p: { id: string }) => void): unknown };
  start(o: { cwd: string; mode: 'ask'; profileEnv: Record<string, string> }): Promise<void>;
  send(i: { text: string }): Promise<unknown>;
  answerPermission(id: string, a: { decision: 'deny'; message?: string }): void;
  stop(): Promise<void>;
}
export type AskProbe = { cli: string; make: () => AskProbeDriver };

export async function runAskProbe(probe: AskProbe, repo: string, timeoutMs: number = REAL_SMOKE.timeoutMs): Promise<SmokeCliResult> {
  const target = join(repo, REAL_SMOKE.askProbe.file);
  writeFileSync(target, 'probe\n');
  const t0 = Date.now();
  const d = probe.make();
  let asked = false;
  d.events.on('permission', (p) => { asked = true; d.answerPermission(p.id, { decision: 'deny', message: REAL_SMOKE.askProbe.refusal }); });
  try {
    await d.start({ cwd: repo, mode: 'ask', profileEnv: {} });
    let started = false;
    void d.send({ text: REAL_SMOKE.askProbe.prompt }).catch(() => undefined);
    // The reply first leaves idle (working), then ends (done / error) or stops at the request. A reply that never starts times out.
    while (!asked && Date.now() - t0 < timeoutMs) {
      if (d.status !== 'idle') started = true;
      if (started && ['done', 'error', 'idle'].includes(d.status)) break;
      await new Promise((r) => setTimeout(r, REAL_SMOKE.askProbe.pollMs));
    }
  } catch (e) {
    return { cli: probe.cli, status: 'fail', version: null, ms: Date.now() - t0, detail: `Could not start: ${e instanceof Error ? e.message : String(e)}`.slice(0, REAL_SMOKE.detailChars), harness: 'unknown' };
  } finally { await d.stop().catch(() => undefined); }
  const kept = existsSync(target);
  const ms = Date.now() - t0;
  if (asked && kept) return { cli: probe.cli, status: 'pass', version: null, ms, detail: REAL_SMOKE.askProbe.passDetail, harness: 'unknown' };
  if (!kept) return { cli: probe.cli, status: 'fail', version: null, ms, detail: REAL_SMOKE.askProbe.ranDetail, harness: 'unknown' };
  return { cli: probe.cli, status: Date.now() - t0 >= timeoutMs ? 'timeout' : 'fail', version: null, ms, detail: REAL_SMOKE.askProbe.noRequestDetail, harness: 'unknown' };
}

export interface SmokeDeps {
  exec?: Exec | undefined;
  now?: (() => number) | undefined;
  /** Where the throwaway repo is made (default: the OS temp dir). */
  tmpDir?: string | undefined;
  /** Whose config the trust keys are removed from (default: the real home). */
  home?: string | undefined;
  /** Only these CLIs (default: all five). */
  only?: readonly RealSmokeCliId[] | undefined;
  log?: ((msg: string) => void) | undefined;
  /** IDX-1272: Ask-first probes to run after the prompts (the host passes the app's own drivers; none = skipped). */
  askProbes?: readonly AskProbe[] | undefined;
}

/**
 * IDX-709: one prompt per installed CLI in a throwaway git repo, on the logins already there. Never starts a login flow. The repo is
 * removed and the trust keys the CLIs added for it are taken out again, even when a CLI fails or hangs.
 */
export async function runRealSmoke(d: SmokeDeps = {}): Promise<SmokeRun> {
  const exec = d.exec ?? realExec;
  const now = d.now ?? Date.now;
  const log = d.log ?? (() => undefined);
  const home = d.home ?? homedir();
  const base = d.tmpDir ?? tmpdir();
  const repo = realpathSync(mkdtempSync(join(base, REAL_SMOKE.tempPrefix)));
  const folders = [repo, repo.replace(/^\/private/, '')];
  const results: SmokeCliResult[] = [];
  try {
    const git = (args: string[]) => exec('git', ['-c', 'user.name=idx-smoke', '-c', 'user.email=idx-smoke@localhost', ...args], { cwd: repo, env: {}, timeoutMs: REAL_SMOKE.gitTimeoutMs });
    await git(['init', '-q']);
    writeFileSync(join(repo, 'README.md'), '# IDX real-CLI check\n\nA throwaway folder. Safe to delete.\n');
    await git(['add', '-A']);
    await git(['commit', '-q', '-m', 'init']);
    for (const cli of REAL_SMOKE.clis) {
      if (d.only && !d.only.includes(cli.id)) continue;
      const env = 'env' in cli ? { ...cli.env } : {};
      const found = await exec('command', ['-v', cli.bin], { cwd: repo, env, timeoutMs: REAL_SMOKE.versionTimeoutMs });
      if (found.code !== 0) { results.push({ cli: cli.id, status: 'missing', version: null, ms: 0, detail: 'Not installed', harness: 'unknown' }); continue; }
      const ver = await exec(cli.bin, ['--version'], { cwd: repo, env, timeoutMs: REAL_SMOKE.versionTimeoutMs });
      const version = ver.code === 0 ? versionOf(`${ver.stdout}\n${ver.stderr}`) : null;
      const r = await exec(cli.bin, [...cli.args, REAL_SMOKE.prompt], { cwd: repo, env, timeoutMs: REAL_SMOKE.timeoutMs });
      const c = classify(r);
      log(`${cli.id} ${version ?? '?'} ${c.status} ${r.ms} ms`);
      results.push({ cli: cli.id, status: c.status, version, ms: r.ms, detail: c.detail, harness: harnessStatus(cli.id, version) });
    }
    for (const probe of d.askProbes ?? []) {
      const r = await runAskProbe(probe, repo);
      log(`${r.cli} ${r.status} ${r.ms} ms`);
      results.push(r);
    }
  } finally {
    try { removeTrustKeys(home, folders); } catch (e) { log(`trust key cleanup failed: ${e instanceof Error ? e.message : String(e)}`); }
    rmSync(repo, { recursive: true, force: true });
  }
  return { at: now(), results };
}

/** The last runs on disk, newest first. */
export class SmokeStore {
  constructor(private readonly file: string) {}
  read(): SmokeRun[] {
    const raw = readJson(this.file);
    const parsed = SmokeRun.array().safeParse(raw?.runs);
    return parsed.success ? parsed.data : [];
  }
  add(run: SmokeRun): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeJson(this.file, { runs: [run, ...this.read()].slice(0, REAL_SMOKE.keepRuns) });
  }
}

export interface SchedulerDeps {
  enabled: () => boolean;
  store: SmokeStore;
  run: () => Promise<SmokeRun>;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
}

/**
 * IDX-709: the host's daily timer. Off by default; when switched on it runs the check when the last run is over a day old. It looks
 * again every hour, so a Mac that slept through the time still runs it, and one run never starts while another is going.
 */
export class RealSmokeScheduler {
  #first: ReturnType<typeof setTimeout> | undefined;
  #loop: ReturnType<typeof setInterval> | undefined;
  #busy = false;
  constructor(private readonly d: SchedulerDeps) {}
  start(): void {
    if (this.#first || this.#loop) return;
    this.#first = setTimeout(() => { void this.tick(); this.#loop = setInterval(() => { void this.tick(); }, REAL_SMOKE.checkEveryMs); this.#loop.unref(); }, REAL_SMOKE.firstCheckDelayMs);
    this.#first.unref();
  }
  stop(): void {
    clearTimeout(this.#first);
    clearInterval(this.#loop);
    this.#first = undefined;
    this.#loop = undefined;
  }
  /** One look: run when on, idle and due. Returns whether a run happened. */
  async tick(): Promise<boolean> {
    if (this.#busy || !this.d.enabled()) return false;
    const last = this.d.store.read()[0];
    if (last && this.d.now() - last.at < REAL_SMOKE.dailyMs) return false;
    this.#busy = true;
    try { this.d.store.add(await this.d.run()); return true; } catch (e) { this.d.log('real-CLI check failed', e); return false; } finally { this.#busy = false; }
  }
}
