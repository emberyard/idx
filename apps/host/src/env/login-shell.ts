import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { LOGIN_ENV, loginShellInvocation } from '@idx/protocol/config';

export type LoginEnv = Record<string, string>;
/** What the login shell answered: its whole env, or `null` with the reason (`timedOut` when it was killed). */
export interface LoginEnvResult { env: LoginEnv | null; timedOut: boolean; error?: string | undefined }
/** Runs the user's login shell and returns its environment. Injectable so every caller is unit-tested. */
export type LoginEnvProbe = (shell: string, timeoutMs: number, env?: Readonly<Record<string, string | undefined>>) => Promise<LoginEnvResult>;

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The `env -0` dump between the first two `mark`s of `out` → name/value pairs, or `null` when the markers are missing.
 * Anything an rc file prints before or after (banners, `nvm` notices, "no job control") is outside the markers.
 * NUL-separated, so multi-line values survive; a newline-separated dump (an `env` without `-0`) is accepted as well.
 * Names that are not identifiers (bash's exported `BASH_FUNC_x%%`) are dropped.
 */
export function parseMarkedEnv(out: string, mark: string): LoginEnv | null {
  const start = out.indexOf(mark);
  if (start < 0) return null;
  const end = out.indexOf(mark, start + mark.length);
  if (end < 0) return null;
  const body = out.slice(start + mark.length, end);
  const entries = body.includes('\0') ? body.split('\0') : body.split('\n');
  const env: LoginEnv = {};
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const name = entry.slice(0, eq);
    if (NAME.test(name)) env[name] = entry.slice(eq + 1);
  }
  return env;
}

/**
 * The shell command: marker, `env -0`, marker (printf, so no newline sneaks into the parse). The marker is printed in
 * two halves: shells such as dash export `$_` (the previous command's last argument) to `env`, and a whole marker
 * there would end the parse early.
 */
export const loginEnvCommand = (mark: string): string => {
  const half = Math.ceil(mark.length / 2);
  const print = `printf '%s%s' '${mark.slice(0, half)}' '${mark.slice(half)}'`;
  return `${print}; command env -0; ${print}`;
};

/**
 * Like VS Code / `shell-env`: `$SHELL -ilc 'env -0'` between unique markers. stdin is closed, TERM=dumb (no prompt
 * themes / cursor codes), and the shell runs in its own process group so a timeout SIGKILLs it and anything its rc
 * started; the promise settles at the timeout even if a grandchild still holds the pipe.
 */
export const realLoginShellEnv: LoginEnvProbe = (shell, timeoutMs, env = process.env) =>
  new Promise((resolve) => {
    const mark = `${LOGIN_ENV.markerPrefix}${randomBytes(8).toString('hex')}__`;
    let out = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (r: LoginEnvResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    };
    let child: ReturnType<typeof spawn>;
    try {
      const command = process.platform === 'win32'
        ? `Write-Output '${mark}'; Get-ChildItem Env: | ForEach-Object { $_.Name + '=' + $_.Value }; Write-Output '${mark}'`
        : loginEnvCommand(mark);
      const inv = loginShellInvocation(process.platform, shell, command);
      child = spawn(inv.file, [...inv.args], {
        stdio: ['ignore', 'pipe', 'ignore'], detached: true, env: { ...env, TERM: 'dumb' },
      });
    } catch (err) {
      done({ env: null, timedOut: false, error: (err as Error).message });
      return;
    }
    const kill = (): void => {
      // A negative pid is a process group. Windows has no POSIX group kill; killing the child is enough.
      if (process.platform !== 'win32') {
        try { if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
      }
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    };
    timer = setTimeout(() => {
      kill();
      done({ env: null, timedOut: true, error: `${shell} -ilc timed out after ${timeoutMs} ms` });
    }, timeoutMs);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      out += chunk;
      if (out.length > LOGIN_ENV.maxOutputBytes) {
        kill();
        done({ env: null, timedOut: false, error: `${shell} -ilc printed more than ${LOGIN_ENV.maxOutputBytes} bytes` });
      }
    });
    child.on('error', (err) => done({ env: null, timedOut: false, error: err.message }));
    child.on('close', (code, signal) => {
      const parsed = parseMarkedEnv(out, mark);
      if (parsed) done({ env: parsed, timedOut: false });
      else done({ env: null, timedOut: false, error: `${shell} -ilc printed no environment (exit ${code ?? signal ?? 'unknown'})` });
    });
  });

/**
 * IDX-96: the host starts serving before the login-shell env is merged (the shell takes ~1 s). Everything that spawns
 * a child or resolves a CLI on PATH awaits this first, so no child ever gets launchd's thin PATH. Resolved by default
 * (tests and hosts that do not manage their env never wait).
 */
let envReady: Promise<void> = Promise.resolve();
export const setLoginEnvReady = (p: Promise<unknown>): void => { envReady = p.then(() => undefined, () => undefined); };
export const loginEnvReady = (): Promise<void> => envReady;

/** The last login-shell answer (set by ShellEnvService), so the `claude` resolver does not run the shell again. */
export interface CachedLoginShell { shell: string; path: string | null; timedOut: boolean }
let cached: CachedLoginShell | null = null;
export const setCachedLoginShell = (c: CachedLoginShell | null): void => { cached = c; };
export const cachedLoginShell = (): CachedLoginShell | null => cached;
