import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { probeClaudeModels, type QueryFn } from '@idx/adapter-claude';
import { CLAUDE_SESSION_ENV } from '@idx/protocol/config';
import { FakePty } from '@idx/salvage-pty/testing';
import { realIo } from '../src/claude/cli-resolver.js';
import { realRun } from '../src/claude/cli-service.js';
import { geminiRun } from '../src/gemini/gemini-cli-service.js';
import { cachedLoginShell, loginEnvCommand, loginEnvReady, parseMarkedEnv, realLoginShellEnv, setCachedLoginShell, setLoginEnvReady, type LoginEnvProbe } from '../src/env/login-shell.js';
import { resolveCli } from '../src/claude/cli-resolver.js';
import { fallbackPath, mergeLoginEnv, mergePath, ShellEnvService } from '../src/env/shell-env.js';
import { TerminalService } from '../src/terminal/terminal-service.js';

const tmpDirs: string[] = [];
const mkTmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-shellenv-')); tmpDirs.push(d); return d; };
afterAll(() => { for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
afterEach(() => setCachedLoginShell(null));

/** A "login shell" script: prints rc noise, runs the `-c` command with /bin/sh, prints more noise. */
function fakeShell(body: string): string {
  const path = join(mkTmp(), 'shell.sh');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const LAUNCHD_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const LOGIN_PATH = '/Users/me/.nvm/versions/node/v22.1.0/bin:/opt/homebrew/bin:/usr/bin:/bin';

describe('parseMarkedEnv', () => {
  const M = '__M__';
  it('reads only between the markers: rc banners before and after are ignored', () => {
    const out = `Welcome to zsh!\nnvm: using v22\n${M}A=1\0PATH=/x:/y\0MULTI=line1\nline2\0${M}\nlogout banner\n${M}`;
    expect(parseMarkedEnv(out, M)).toEqual({ A: '1', PATH: '/x:/y', MULTI: 'line1\nline2' });
  });
  it('accepts values containing "=", drops non-identifier names (exported bash functions)', () => {
    expect(parseMarkedEnv(`${M}X=a=b\0BASH_FUNC_f%%=() {  echo; }\0=bad\0${M}`, M)).toEqual({ X: 'a=b' });
  });
  it('falls back to newline-separated output; missing markers → null', () => {
    expect(parseMarkedEnv(`${M}A=1\nB=2\n${M}`, M)).toEqual({ A: '1', B: '2' });
    expect(parseMarkedEnv('no markers here', M)).toBeNull();
    expect(parseMarkedEnv(`${M}A=1 (killed before the closing marker)`, M)).toBeNull();
  });
});

describe('realLoginShellEnv (runs a real process)', () => {
  it('parses the env between markers despite noisy rc output, with TERM=dumb and the given env', async () => {
    const shell = fakeShell('echo "Last login: banner"; printf "fortune says hi\\n" >&1; /bin/sh -c "$2"; echo "bye from .zlogout"');
    const r = await realLoginShellEnv(shell, 5000, { PATH: LAUNCHD_PATH, IDX_TEST_MARK: 'x y\nz' });
    expect(r.timedOut).toBe(false);
    expect(r.env).toMatchObject({ PATH: LAUNCHD_PATH, TERM: 'dumb', IDX_TEST_MARK: 'x y\nz' });
  });

  it('dash-style shells that export `$_` (the last printf argument) do not cut the env short', async () => {
    // dash puts the previous command's last argument in `env` as `_`: no single argument may be the whole marker.
    const mark = '__IDX_LOGIN_ENV_0123456789abcdef__';
    const cmd = loginEnvCommand(mark);
    const args = [...cmd.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    expect(args).not.toContain(mark);
    expect(cmd.split(mark).length).toBe(1);
    // A shell that exports `_` = the first printf's last argument, the way dash does, then runs the command.
    const shell = fakeShell(`export _='${args.at(-1) ?? ''}'\n/bin/sh -c "$2"`);
    const r = await realLoginShellEnv(shell, 5000, { PATH: LAUNCHD_PATH, ZZZ_AFTER: 'kept' });
    expect(r.env).toMatchObject({ PATH: LAUNCHD_PATH, ZZZ_AFTER: 'kept' });
  });

  it.runIf(existsSync('/bin/dash'))('a real dash login shell returns its PATH (CI: /bin/sh is dash)', async () => {
    const r = await realLoginShellEnv('/bin/dash', 5000, { PATH: LAUNCHD_PATH, HOME: mkTmp() });
    expect(r.env?.PATH).toEqual(expect.stringContaining('/'));
  });

  it('times out: SIGKILLs the shell (and a background child holding stdout) and settles at the timeout', async () => {
    const shell = fakeShell('sleep 30 &\nsleep 30');
    const t0 = Date.now();
    const r = await realLoginShellEnv(shell, 200, { PATH: LAUNCHD_PATH });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r).toMatchObject({ env: null, timedOut: true });
    expect(r.error).toMatch(/timed out after 200 ms/);
  });

  it('a shell that prints no env is a failure, not a timeout; a missing shell too', async () => {
    expect(await realLoginShellEnv(fakeShell('echo only noise'), 5000, { PATH: LAUNCHD_PATH })).toMatchObject({ env: null, timedOut: false });
    const missing = await realLoginShellEnv('/nonexistent/shell', 5000, { PATH: LAUNCHD_PATH });
    expect(missing).toMatchObject({ env: null, timedOut: false });
    expect(missing.error).toBeTruthy();
  });
});

describe('mergeLoginEnv', () => {
  it('PATH: login entries first, then current entries not already present (deduped, no empties)', () => {
    const { env, imported } = mergeLoginEnv({ PATH: '/custom/bin:/usr/bin::/bin' }, { PATH: `${LOGIN_PATH}:/opt/homebrew/bin` });
    expect(env.PATH).toBe('/Users/me/.nvm/versions/node/v22.1.0/bin:/opt/homebrew/bin:/usr/bin:/bin:/custom/bin');
    expect(imported).toContain('PATH');
    expect(mergePath('/a:/b', '/b:/c', undefined, '')).toBe('/a:/b:/c');
  });

  it('imports NVM_*, HOMEBREW_*, LANG and LC_* from the login shell (they win), other user vars only when absent', () => {
    const base = { PATH: LAUNCHD_PATH, LANG: 'C', EDITOR: 'nano', HOME: '/Users/me' };
    const login = {
      PATH: LOGIN_PATH, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', NVM_DIR: '/Users/me/.nvm', NVM_BIN: '/Users/me/.nvm/versions/node/v22.1.0/bin',
      HOMEBREW_PREFIX: '/opt/homebrew', EDITOR: 'vim', GOPATH: '/Users/me/go', HOME: '/elsewhere',
    };
    const { env, imported } = mergeLoginEnv(base, login);
    expect(env).toMatchObject({
      LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', NVM_DIR: '/Users/me/.nvm', HOMEBREW_PREFIX: '/opt/homebrew', GOPATH: '/Users/me/go',
      EDITOR: 'nano', HOME: '/Users/me',
    });
    expect(imported).toEqual(['GOPATH', 'HOMEBREW_PREFIX', 'LANG', 'LC_ALL', 'NVM_BIN', 'NVM_DIR', 'PATH']);
  });

  it('never imports or overrides IDX_* / ELECTRON_* / IDX, Claude session markers, or the probe shell state', () => {
    const base = { PATH: LAUNCHD_PATH, IDX_DATA_DIR: '/data', ELECTRON_RUN_AS_NODE: '1' };
    const login = {
      PATH: LOGIN_PATH, IDX_DATA_DIR: '/other', IDX_FAKE_DRIVER: '1', IDX: '1', ELECTRON_RUN_AS_NODE: '0', ELECTRON_ENABLE_LOGGING: '1',
      CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'abc', CLAUDE_CODE_MESSAGING_SOCKET: '/s', [CLAUDE_SESSION_ENV.forcePersistence]: '0',
      SHLVL: '2', PWD: '/x', _: '/usr/bin/env', TERM: 'dumb', TERM_SESSION_ID: 'w0',
    };
    const { env, imported } = mergeLoginEnv(base, login);
    expect(imported).toEqual(['PATH']);
    expect(env).toEqual({ PATH: mergePath(LOGIN_PATH, LAUNCHD_PATH), IDX_DATA_DIR: '/data', ELECTRON_RUN_AS_NODE: '1' });
  });
});

describe('fallbackPath (login shell failed)', () => {
  it('prepends the newest nvm Node, Homebrew and the CLI install dirs that exist, then keeps the current PATH', async () => {
    const existing = new Set(['/Users/me/.nvm/versions/node/v22.10.1/bin', '/opt/homebrew/bin', '/Users/me/.local/bin']);
    const path = await fallbackPath({ PATH: LAUNCHD_PATH }, '/Users/me', {
      listDir: async (p) => (p === '/Users/me/.nvm/versions/node' ? ['v20.9.0', 'v22.10.1', 'v22.2.0'] : []),
      exists: (p) => existing.has(p),
    });
    expect(path).toBe(`/Users/me/.nvm/versions/node/v22.10.1/bin:/opt/homebrew/bin:/Users/me/.local/bin:${LAUNCHD_PATH}`);
  });
});

/** A probe that answers `login` (or fails) and records its calls. */
function probe(answer: Awaited<ReturnType<LoginEnvProbe>>): LoginEnvProbe & { calls: Array<[string, number]> } {
  const calls: Array<[string, number]> = [];
  const fn = (async (shell: string, timeoutMs: number) => { calls.push([shell, timeoutMs]); return answer; }) as LoginEnvProbe & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

describe('ShellEnvService', () => {
  it('merges into the target, strips Claude session markers after the merge, and caches the login PATH for the resolver', async () => {
    const target: Record<string, string | undefined> = { PATH: LAUNCHD_PATH, SHELL: '/bin/zsh', HOME: '/Users/me', IDX_DATA_DIR: '/data' };
    const p = probe({ env: { PATH: LOGIN_PATH, NVM_DIR: '/Users/me/.nvm', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'leak', IDX_DATA_DIR: '/x' }, timedOut: false });
    let t = 1_000;
    const svc = new ShellEnvService({ target, probe: p, now: () => (t += 50), timeoutMs: 1234 });
    const status = await svc.refresh();
    expect(p.calls).toEqual([['/bin/zsh', 1234]]);
    expect(target.PATH).toBe(mergePath(LOGIN_PATH, LAUNCHD_PATH));
    expect(target).toMatchObject({ NVM_DIR: '/Users/me/.nvm', IDX_DATA_DIR: '/data', [CLAUDE_SESSION_ENV.forcePersistence]: '1' });
    expect(target.CLAUDECODE).toBeUndefined();
    expect(target.CLAUDE_CODE_SESSION_ID).toBeUndefined();
    expect(status).toMatchObject({ source: 'login-shell', shell: '/bin/zsh', path: target.PATH, durationMs: 50, timedOut: false, imported: ['NVM_DIR', 'PATH'] });
    expect(svc.status()).toEqual(status);
    expect(cachedLoginShell()).toEqual({ shell: '/bin/zsh', path: LOGIN_PATH, timedOut: false });
    // The claude resolver now reuses that answer instead of running the shell again.
    expect(await realIo.loginShellPath('/bin/zsh', 5000)).toEqual({ path: LOGIN_PATH, timedOut: false });
  });

  it('a refresh re-merges onto the starting env: no PATH growth, vars the shell dropped are removed', async () => {
    const target: Record<string, string | undefined> = { PATH: LAUNCHD_PATH, SHELL: '/bin/zsh' };
    let answer: Record<string, string> = { PATH: '/a:/usr/bin', NVM_DIR: '/n', GOPATH: '/g' };
    const svc = new ShellEnvService({ target, probe: async () => ({ env: answer, timedOut: false }) });
    await svc.refresh();
    answer = { PATH: '/b:/usr/bin', NVM_DIR: '/n2' };
    const s = await svc.refresh();
    expect(target.PATH).toBe(`/b:/usr/bin:/bin:/usr/sbin:/sbin`);
    expect(target.NVM_DIR).toBe('/n2');
    expect('GOPATH' in target).toBe(false);
    expect(s.imported).toEqual(['NVM_DIR', 'PATH']);
  });

  it('concurrent refreshes share one shell run', async () => {
    const p = probe({ env: { PATH: '/a' }, timedOut: false });
    const svc = new ShellEnvService({ target: { PATH: '/b', SHELL: '/bin/zsh' }, probe: p });
    await Promise.all([svc.refresh(), svc.refresh()]);
    expect(p.calls).toHaveLength(1);
  });

  it('timeout → fallback: common dirs prepended, reported and logged; the resolver does not rerun the shell', async () => {
    const target: Record<string, string | undefined> = { PATH: LAUNCHD_PATH, SHELL: '/bin/zsh', HOME: '/Users/me' };
    const log = vi.fn();
    const svc = new ShellEnvService({
      target, log, probe: probe({ env: null, timedOut: true, error: '/bin/zsh -ilc timed out after 10000 ms' }),
      listDir: async () => [], exists: (d) => d === '/opt/homebrew/bin',
    });
    const s = await svc.refresh();
    expect(target.PATH).toBe(`/opt/homebrew/bin:${LAUNCHD_PATH}`);
    expect(s).toMatchObject({ source: 'fallback', timedOut: true, error: '/bin/zsh -ilc timed out after 10000 ms', imported: ['PATH'] });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('login shell env unavailable'));
    expect(await realIo.loginShellPath('/bin/zsh', 5000)).toEqual({ path: null, timedOut: true });
  });
});

describe('spawn sites build their env from the merged process.env', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });
  const MERGED_DIR = '/idx-test/login/bin';
  const applyToProcessEnv = async (): Promise<void> => {
    process.env.CLAUDECODE = '1';
    await new ShellEnvService({
      target: process.env, probe: async () => ({ env: { PATH: `${MERGED_DIR}:/usr/bin:/bin`, NVM_DIR: '/idx-test/nvm', CLAUDE_CODE_SESSION_ID: 'leak' }, timedOut: false }),
    }).refresh();
  };

  it('Claude CLI checks and Gemini checks (real child processes) see the merged PATH and no session markers', async () => {
    await applyToProcessEnv();
    const script = ['-c', 'printf "%s|%s|%s" "$PATH" "$NVM_DIR" "${CLAUDECODE:-none}"'];
    const claude = await realRun('/bin/sh', script, 5000);
    expect(claude.stdout.split('|')).toEqual([expect.stringMatching(new RegExp(`^${MERGED_DIR}:`)), '/idx-test/nvm', 'none']);
    const gemini = await geminiRun('/bin/sh', script, 5000);
    expect(gemini.stdout).toContain(`${MERGED_DIR}:`);
  });

  it('terminals (PTY env) inherit it', async () => {
    await applyToProcessEnv();
    FakePty.reset();
    const svc = new TerminalService({
      spawn: FakePty.spawn, emit: () => {}, profileEnv: async () => ({}), pauseChatForHandoff: async () => ({ providerSessionId: 'p', cwd: '/proj' }),
      home: '/home/me', shell: '/bin/zsh', exists: () => true, now: () => 1,
    });
    await svc.open({ terminalId: 't1', projectId: 'p1', cwd: '/proj', cols: 80, rows: 24 });
    const env = FakePty.spawned.at(-1)!.req.env;
    expect(env.PATH?.startsWith(`${MERGED_DIR}:`)).toBe(true);
    expect(env.NVM_DIR).toBe('/idx-test/nvm');
    expect(env.CLAUDE_CODE_SESSION_ID).toBeUndefined();
    svc.shutdown();
  });

  it('the Claude model probe / SDK chats (baseEnv = process.env copy) inherit it', async () => {
    await applyToProcessEnv();
    let seen: Record<string, string | undefined> | undefined;
    const query = ((args: { options: { env: Record<string, string | undefined> } }) => {
      seen = args.options.env;
      return {
        supportedModels: async () => [], close: () => {},
        async *[Symbol.asyncIterator]() { /* no messages */ },
      };
    }) as unknown as QueryFn;
    await probeClaudeModels({ claudeExecutable: '/bin/claude', cwd: '/tmp', baseEnv: { ...process.env }, timeoutMs: 1000, query });
    expect(seen?.PATH?.startsWith(`${MERGED_DIR}:`)).toBe(true);
    expect(seen?.CLAUDECODE).toBeUndefined();
  });
});

describe('IDX-96: the login-shell import never blocks startup, and nothing spawns before it lands', () => {
  const saved = { ...process.env };
  afterEach(() => {
    setLoginEnvReady(Promise.resolve());
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });
  const MERGED_DIR = '/idx-test/late/bin';
  /** A login shell that answers only when `release()` is called; its import is the startup gate, as in main.ts. */
  const slowImport = (): { release: () => void; refreshed: Promise<unknown> } => {
    let release!: () => void;
    const answered = new Promise<void>((r) => { release = r; });
    process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    const svc = new ShellEnvService({
      target: process.env,
      probe: async () => { await answered; return { env: { PATH: `${MERGED_DIR}:/usr/bin:/bin` }, timedOut: false }; },
    });
    const refreshed = svc.refresh();
    setLoginEnvReady(refreshed);
    return { release, refreshed };
  };

  it('the gate is open by default (tests and hosts that do not manage their env never wait)', async () => {
    await expect(Promise.race([loginEnvReady().then(() => 'open'), new Promise((r) => setTimeout(() => r('blocked'), 50))])).resolves.toBe('open');
  });

  it('a failed import still opens the gate (spawns fall through to the fallback env, never hang)', async () => {
    setLoginEnvReady(Promise.reject(new Error('boom')));
    await expect(loginEnvReady()).resolves.toBeUndefined();
  });

  it('CLI checks, CLI lookups and terminals started during the import wait for it and get the merged PATH', async () => {
    const { release, refreshed } = slowImport();
    const script = ['-c', 'printf "%s" "$PATH"'];
    const done: string[] = [];
    const claude = realRun('/bin/sh', script, 5000).then((r) => { done.push('claude'); return r; });
    const gemini = geminiRun('/bin/sh', script, 5000).then((r) => { done.push('gemini'); return r; });
    // As in the host: the lookup reuses the import's cached login PATH; before the gate it would find none and run
    // a second login shell (or miss the CLI).
    const lookup = resolveCli({
      home: '/home/me', env: process.env, io: {
        isExecutable: async (p) => p === `${MERGED_DIR}/gemini`,
        listDir: async () => [], loginShellPath: async () => ({ path: cachedLoginShell()?.path ?? null, timedOut: false }),
      },
    }, { binaryName: 'gemini', envPath: 'IDX_TEST_NO_SUCH_ENV', candidateDirs: [] }).then((r) => { done.push('lookup'); return r; });
    FakePty.reset();
    const svc = new TerminalService({
      spawn: FakePty.spawn, emit: () => {}, profileEnv: async () => ({}), pauseChatForHandoff: async () => ({ providerSessionId: 'p', cwd: '/proj' }),
      home: '/home/me', shell: '/bin/zsh', exists: () => true, now: () => 1,
    });
    const term = svc.open({ terminalId: 't-early', projectId: 'p1', cwd: '/proj', cols: 80, rows: 24 }).then((r) => { done.push('terminal'); return r; });
    await new Promise((r) => setTimeout(r, 300));
    expect(done).toEqual([]); // nothing ran on launchd's PATH while the shell was still answering
    expect(FakePty.spawned).toHaveLength(0);
    release();
    await refreshed;
    expect((await claude).stdout.startsWith(`${MERGED_DIR}:`)).toBe(true);
    expect((await gemini).stdout).toContain(`:${MERGED_DIR}:`); // its own bin dir first, then the merged PATH
    const found = await lookup;
    expect(found.found && found.path).toBe(`${MERGED_DIR}/gemini`);
    await term;
    expect(FakePty.spawned.at(-1)!.req.env.PATH?.startsWith(`${MERGED_DIR}:`)).toBe(true);
    svc.shutdown();
  });
});
