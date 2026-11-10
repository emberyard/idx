import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sep } from 'node:path';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { SHIP_ALLOW, SHIP_HOST } from '@idx/protocol/config-review';
import { assertShipGhAllowed, assertShipGitAllowed, type ShipGitContext } from './git-allow.js';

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

function run(file: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv, o: RunOpts, timeoutDefault: number): Promise<RunResult> {
  return new Promise((done) => {
    const maxBytes = o.maxBytes ?? SHIP_HOST.limits.outputBytes;
    let out = Buffer.alloc(0);
    let err = Buffer.alloc(0);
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
    try { child = spawn(file, [...args], { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch { missing = true; done({ code: -1, stdout: '', stderr: '', missing: true, timedOut: false }); return; }
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, o.timeoutMs ?? timeoutDefault);
    child.stdout?.on('data', (d: Buffer) => { if (out.length < maxBytes) out = Buffer.concat([out, d]).subarray(0, maxBytes); });
    child.stderr?.on('data', (d: Buffer) => { if (err.length < SHIP_HOST.limits.stderrBytes) err = Buffer.concat([err, d]).subarray(0, SHIP_HOST.limits.stderrBytes); });
    child.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') missing = true; finish(-1); });
    child.on('close', (code) => finish(code ?? -1));
    child.stdin?.on('error', () => { /* the program ended before reading: its exit code says why */ });
    if (o.stdin !== undefined) child.stdin?.end(o.stdin); else child.stdin?.end();
  });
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
    return run('git', args, cwd, { ...this.base(), ...SHIP_ALLOW.git.env, GCM_INTERACTIVE: 'never' }, o, push ? SHIP_HOST.limits.pushMs : SHIP_HOST.limits.gitMs);
  }

  /** `gh <args>` in `cwd`, after the allow-list says yes. Same env as `links-service.ts` (never prompt, page or update-check); never signs in. */
  async gh(cwd: string, args: readonly string[], o: RunOpts = {}): Promise<RunResult> {
    assertShipGhAllowed(args);
    this.deps.onCall?.({ tool: 'gh', cwd, args });
    const write = args[0] === 'pr' && args[1] === 'create';
    return run(this.deps.ghBinary?.() ?? JIRA_LINKS.gh.binary, args, cwd, { ...this.base(), ...SHIP_ALLOW.gh.env }, o, write ? SHIP_HOST.limits.ghWriteMs : args[0] === 'run' ? SHIP_HOST.limits.logMs : SHIP_HOST.limits.ghReadMs);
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
