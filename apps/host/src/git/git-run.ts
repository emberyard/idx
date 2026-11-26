import { spawn } from 'node:child_process';
import { accessSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sep } from 'node:path';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { SHIP_ALLOW, SHIP_HOST } from '@idx/protocol/config-review';
import { assertShipGhAllowed, assertShipGitAllowed, type ShipGitContext } from './git-allow.js';
import { GUARD_REFUSED, GUARD_UNKNOWN, gitGuard, guardArgs, levelFor } from './safe-git.js';

/**
 * IDX-1166 lane C: how the host runs git and gh for review and ship. Every command is checked by the allow-list FIRST and runs as an
 * argument array with no shell, so no branch name, message, title or body can become a flag or a command. The message and the PR body
 * travel on stdin. Output is capped and every run has a time limit.
 */

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  /** The program is not installed. */
  missing: boolean;
  timedOut: boolean;
}

export interface RunOpts {
  stdin?: string | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
}

/** A recorded call, for tests and the live check: what was run (never the stdin text). */
export type RunCall = { tool: 'git' | 'gh'; cwd: string; args: readonly string[] };

export interface RunnerDeps {
  /** The `gh` program. Default `JIRA_LINKS.gh.binary`. */
  ghBinary?: (() => string) | undefined;
  /** The environment the programs inherit. Default `process.env`. */
  env?: Readonly<Record<string, string | undefined>> | undefined;
  onCall?: ((call: RunCall) => void) | undefined;
}

/** Variables that would point git at another repository, folder or index than the one the command is run in. */
const POINTERS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CEILING_DIRECTORIES'];

/**
 * Keeps at most `maxBytes`. Copies only the bytes that are kept: `Buffer.concat` of a huge chunk and then `subarray`
 * would leave the whole chunk alive behind a short view.
 */
export function takeCapped(have: Buffer, chunk: Buffer, maxBytes: number): Buffer {
  if (have.length >= maxBytes) return have;
  const room = maxBytes - have.length;
  return Buffer.concat([have, chunk.length <= room ? chunk : chunk.subarray(0, room)]);
}

/** Spawn reports ENOENT for a missing program and for a missing working directory. Only the first is "not installed". */
export function reportedMissing(file: string, code: string | undefined): boolean {
  if (code !== 'ENOENT') return false;
  try { accessSync(file); return false; } catch { return true; }
}

/** Runs `file` with no shell. Exported so a test can prove the cap, the missing-cwd case, and a deadline that a grandchild would otherwise hold open. */
export function runHostCommand(file: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv, o: RunOpts, timeoutDefault: number): Promise<RunResult> {
  return new Promise((done) => {
    const maxBytes = o.maxBytes ?? SHIP_HOST.limits.outputBytes;
    const errMax = SHIP_HOST.limits.stderrBytes;
    let out: Buffer = Buffer.alloc(0);
    let err: Buffer = Buffer.alloc(0);
    let timedOut = false;
    let missing = false;
    let finished = false;
    const finish = (code: number): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done({ code, stdout: out.toString('utf8'), stderr: err.toString('utf8'), missing, timedOut });
    };
    let child: ReturnType<typeof spawn>;
    try { child = spawn(file, [...args], { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { missing = reportedMissing(file, (e as NodeJS.ErrnoException).code); done({ code: -1, stdout: '', stderr: '', missing, timedOut: false }); return; }
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      // A grandchild that inherited the pipes keeps `close` from firing after the direct child has exited. Drop the pipes.
      for (const s of [child.stdout, child.stderr, child.stdin]) { try { s?.destroy(); } catch { /* closed */ } }
    }, o.timeoutMs ?? timeoutDefault);
    child.stdout?.on('error', () => { /* destroy on timeout */ });
    child.stderr?.on('error', () => { /* destroy on timeout */ });
    child.stdout?.on('data', (d: Buffer) => { out = takeCapped(out, d, maxBytes); });
    child.stderr?.on('data', (d: Buffer) => { err = takeCapped(err, d, errMax); });
    child.on('error', (e: NodeJS.ErrnoException) => { if (reportedMissing(file, e.code)) missing = true; finish(-1); });
    child.on('close', (code) => finish(code ?? -1));
    child.stdin?.on('error', () => { /* the program ended before reading: its exit code says why */ });
    if (o.stdin !== undefined) child.stdin?.end(o.stdin); else child.stdin?.end();
  });
}

/** Nothing was started (IDX-1411): the folder's git settings could not be checked, or the folder sets its own filter or signing program. */
function guardStopped(reason: 'unknown' | 'own-program'): RunResult {
  return reason === 'unknown'
    ? { code: GUARD_UNKNOWN, stdout: '', stderr: SHIP_HOST.copy.settingsUnchecked, missing: false, timedOut: false }
    : { code: GUARD_REFUSED, stdout: '', stderr: SHIP_HOST.copy.ownProgram, missing: false, timedOut: false };
}

export class ShipRunner {
  constructor(private readonly deps: RunnerDeps = {}) {}

  private base(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...(this.deps.env ?? process.env) };
    for (const k of POINTERS) delete env[k];
    return env;
  }

  /** `git <args>` in `cwd`, after the allow-list says yes. Throws `ShipNotAllowed` (nothing started) otherwise. */
  async git(cwd: string, args: readonly string[], o: RunOpts & { ctx?: ShipGitContext | undefined } = {}): Promise<RunResult> {
    assertShipGitAllowed(args, o.ctx);
    this.deps.onCall?.({ tool: 'git', cwd, args });
    const push = args[0] === 'push';
    const guard = await gitGuard(cwd, { ...this.base(), ...SHIP_ALLOW.git.env, GCM_INTERACTIVE: 'never' }, levelFor(args));
    if (!guard.ok) return guardStopped(guard.reason);
    return runHostCommand('git', guardArgs(args), cwd, guard.env, o, push ? SHIP_HOST.limits.pushMs : SHIP_HOST.limits.gitMs);
  }

  /** `gh <args>` in `cwd`, after the allow-list says yes. Same env as `links-service.ts` (never prompt, page or update-check); never signs in. */
  async gh(cwd: string, args: readonly string[], o: RunOpts = {}): Promise<RunResult> {
    assertShipGhAllowed(args);
    this.deps.onCall?.({ tool: 'gh', cwd, args });
    const write = args[0] === 'pr' && args[1] === 'create';
    // gh starts git itself (status, push) in this folder, with this environment: the same guard applies.
    const guard = await gitGuard(cwd, { ...this.base(), ...SHIP_ALLOW.gh.env }, write ? 'plain' : 'read');
    if (!guard.ok) return guardStopped(guard.reason);
    return runHostCommand(this.deps.ghBinary?.() ?? JIRA_LINKS.gh.binary, args, cwd, guard.env, o, write ? SHIP_HOST.limits.ghWriteMs : args[0] === 'run' ? SHIP_HOST.limits.logMs : SHIP_HOST.limits.ghReadMs);
  }
}

/**
 * The `gh` the host runs: always `JIRA_LINKS.gh.binary`, except that a host running with a scratch data folder (the data root is inside the OS
 * temp folder) may be pointed at a fake by `IDX_GH_BINARY`. A real install never is: its data folder is not a temp folder.
 */
export function ghBinaryFor(env: Readonly<Record<string, string | undefined>>, dataRoot: string): string {
  const fake = env[SHIP_HOST.ghBinaryEnv];
  if (fake === undefined || fake === '') return JIRA_LINKS.gh.binary;
  try {
    const temp = realpathSync(tmpdir());
    const root = realpathSync(dataRoot);
    if (root === temp || root.startsWith(temp + sep)) return fake;
  } catch { /* an unreadable folder is not a scratch folder */ }
  return JIRA_LINKS.gh.binary;
}
