import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CLAUDE_CLI, fallbackShellFor } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { candidateDirs, realLoginShellPath, resolveClaudeCli, type ResolverIo } from '../src/claude/cli-resolver.js';
import { ClaudeCliService, fileRemembered, parseVersion, type Run } from '../src/claude/cli-service.js';

const HOME = '/Users/me';
/** A fake machine: `files` are executables; `shellPath` is what the login shell reports (null = failed/timeout). */
function io(files: string[], shellPath: string | null = '/usr/bin:/bin', opts: { timedOut?: boolean; dirs?: Record<string, string[]> } = {}): ResolverIo & { shellCalls: Array<[string, number]> } {
  const shellCalls: Array<[string, number]> = [];
  return {
    shellCalls,
    isExecutable: async (p) => files.includes(p),
    listDir: async (p) => opts.dirs?.[p] ?? [],
    loginShellPath: async (shell, timeoutMs) => { shellCalls.push([shell, timeoutMs]); return { path: shellPath, timedOut: opts.timedOut ?? false }; },
  };
}

describe('resolveClaudeCli (IDX-46)', () => {
  it('1. an explicit setting wins over everything', async () => {
    const r = await resolveClaudeCli({ home: HOME, env: { IDX_CLAUDE_PATH: '/env/claude' }, setting: '~/bin/claude', io: io(['/Users/me/bin/claude', '/env/claude', '/opt/homebrew/bin/claude']) });
    expect(r).toMatchObject({ found: true, path: '/Users/me/bin/claude', source: 'setting' });
  });

  it('2. then $IDX_CLAUDE_PATH', async () => {
    const r = await resolveClaudeCli({ home: HOME, env: { IDX_CLAUDE_PATH: '/env/claude' }, io: io(['/env/claude']) });
    expect(r).toMatchObject({ found: true, path: '/env/claude', source: 'env' });
  });

  it('a broken explicit path does not stop the search, and is reported', async () => {
    const r = await resolveClaudeCli({ home: HOME, env: {}, setting: '/nope/claude', io: io(['/Users/me/.local/bin/claude'], '') });
    expect(r).toMatchObject({ found: true, path: '/Users/me/.local/bin/claude', source: 'common', ignoredPath: '/nope/claude' });
    expect(r.tried[0]).toBe('/nope/claude');
  });

  it('3. then the login shell PATH ($SHELL -ilc), which a Finder-launched app does not inherit', async () => {
    const m = io(['/Users/me/.nvm/versions/node/v22.1.0/bin/claude', '/Users/me/.local/bin/claude'], '/usr/bin:/Users/me/.nvm/versions/node/v22.1.0/bin');
    const r = await resolveClaudeCli({ home: HOME, env: { SHELL: '/bin/bash' }, io: m });
    expect(r).toMatchObject({ found: true, path: '/Users/me/.nvm/versions/node/v22.1.0/bin/claude', source: 'login-shell' });
    expect(m.shellCalls).toEqual([['/bin/bash', CLAUDE_CLI.loginShellTimeoutMs]]);
  });

  it('uses the fallback shell when $SHELL is unset', async () => {
    const m = io([]);
    await resolveClaudeCli({ home: HOME, env: {}, io: m });
    expect(m.shellCalls[0]?.[0]).toBe(fallbackShellFor(process.platform)); // IDX-701: zsh on macOS, sh elsewhere
  });

  it('windows: a drive PATH and claude.exe, with no Homebrew folder', async () => {
    const { join: j } = await import('node:path');
    const hit = j('C:\\Users\\me\\bin', 'claude.exe');
    const r = await resolveClaudeCli({
      home: 'C:/Users/me', env: {}, platform: 'win32',
      io: io([hit], 'C:\\Users\\me\\bin;C:\\Windows'),
    });
    expect(r).toMatchObject({ found: true, path: hit, source: 'login-shell' });
    expect(r.tried.join('\n')).not.toContain('homebrew');
  });

  it('4. then the common install locations, in config order', async () => {
    const r = await resolveClaudeCli({ home: HOME, env: {}, io: io(['/usr/local/bin/claude', '/Users/me/.bun/bin/claude'], '/usr/bin') });
    expect(r).toMatchObject({ found: true, path: '/usr/local/bin/claude', source: 'common' });
    expect(r.tried).toEqual(expect.arrayContaining(['/Users/me/.local/bin/claude', '/Users/me/.claude/local/claude', '/opt/homebrew/bin/claude']));
  });

  it('a login shell that times out is skipped (and noted); the common locations still work', async () => {
    const r = await resolveClaudeCli({ home: HOME, env: {}, io: io(['/opt/homebrew/bin/claude'], null, { timedOut: true }) });
    expect(r).toMatchObject({ found: true, path: '/opt/homebrew/bin/claude', source: 'common' });
    expect(r.tried[0]).toMatch(/timed out after 5000 ms/);
  });

  it('searches nvm Node bins newest first and $NPM_CONFIG_PREFIX/bin', async () => {
    const dirs = await candidateDirs(HOME, { NPM_CONFIG_PREFIX: '~/npm' }, { listDir: async () => ['v18.20.0', 'v22.10.1', 'v20.9.0', '.cache'] });
    expect(dirs.slice(-4)).toEqual(['/Users/me/npm/bin', '/Users/me/.nvm/versions/node/v22.10.1/bin', '/Users/me/.nvm/versions/node/v20.9.0/bin', '/Users/me/.nvm/versions/node/v18.20.0/bin']);
    const r = await resolveClaudeCli({ home: HOME, env: {}, io: io(['/Users/me/.nvm/versions/node/v20.9.0/bin/claude'], '', { dirs: { '/Users/me/.nvm/versions/node': ['v20.9.0'] } }) });
    expect(r).toMatchObject({ found: true, source: 'common', path: '/Users/me/.nvm/versions/node/v20.9.0/bin/claude' });
  });

  it('not found: every location tried, each once', async () => {
    const r = await resolveClaudeCli({ home: HOME, env: { IDX_CLAUDE_PATH: '/x/claude' }, io: io([], '/usr/local/bin:/usr/bin') });
    expect(r.found).toBe(false);
    expect(r.ignoredPath).toBe('/x/claude');
    expect(new Set(r.tried).size).toBe(r.tried.length);
    expect(r.tried).toContain('/usr/local/bin/claude');
  });

  it('the real login-shell probe is bounded by its timeout', async () => {
    // A "shell" whose rc hangs: killed at the timeout, reported as timed out, no PATH.
    const dir = mkdtempSync(join(tmpdir(), 'idx-shell-'));
    const shell = join(dir, 'hang.sh');
    writeFileSync(shell, '#!/bin/sh\nsleep 30\n');
    chmodSync(shell, 0o755);
    const t0 = Date.now();
    const r = await realLoginShellPath(shell, 200);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r).toEqual({ path: null, timedOut: true });
    rmSync(dir, { recursive: true, force: true });
  });

  it('the real login-shell probe reads PATH between markers despite rc noise', async () => {
    const r = await realLoginShellPath('/bin/sh', 5000);
    expect(r.path).toEqual(expect.stringContaining('/'));
  });
});

describe('ClaudeCliService (IDX-46/47)', () => {
  const run = (out: Record<string, { code: number | null; stdout: string; timedOut?: boolean }>): Run =>
    vi.fn(async (_file: string, args: readonly string[]) => ({ timedOut: false, ...(out[args.join(' ')] ?? { code: 127, stdout: '' }) }));

  it('check: version + signed in from `claude auth status --json`', async () => {
    const svc = new ClaudeCliService({ setting: () => '', home: HOME, env: {}, io: io(['/Users/me/.local/bin/claude'], ''), run: run({
      '--version': { code: 0, stdout: '2.1.295 (Claude Code)\n' },
      'auth status --json': { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' },
    }) });
    expect(await svc.check()).toMatchObject({ found: true, path: '/Users/me/.local/bin/claude', version: '2.1.295', signedIn: true, authMethod: 'claude.ai', source: 'common' });
  });

  it('check: signed out (exit 1 with JSON) and unreadable auth (null)', async () => {
    const mk = (auth: { code: number; stdout: string }) => new ClaudeCliService({ setting: () => '/c', home: HOME, env: {}, io: io(['/c']), run: run({ '--version': { code: 0, stdout: '2.1.296 (Claude Code)' }, 'auth status --json': auth }) });
    expect(await mk({ code: 1, stdout: '{"loggedIn":false,"authMethod":"none"}' }).check()).toMatchObject({ found: true, signedIn: false, version: '2.1.296' });
    const unknown = await mk({ code: 2, stdout: 'error: unknown command' }).check();
    expect(unknown.signedIn).toBeNull();
    expect(unknown.authMethod).toBeUndefined();
  });

  it('check: an executable that is not a working claude is reported, not trusted', async () => {
    const svc = new ClaudeCliService({ setting: () => '/bin/false', home: HOME, env: {}, io: io(['/bin/false']), run: run({ '--version': { code: null, stdout: '', timedOut: true } }) });
    expect(await svc.check()).toMatchObject({ found: false, path: '/bin/false', error: expect.stringMatching(/not a working Claude Code.*timed out/) });
  });

  it('check: one slow `--version` is asked again before the CLI is called broken', async () => {
    let n = 0;
    const slowOnce: Run = vi.fn(async (_f: string, args: readonly string[]) => {
      if (args[0] === '--version') return n++ === 0 ? { code: null, stdout: '', timedOut: true } : { code: 0, stdout: '2.1.295 (Claude Code)', timedOut: false };
      return { code: 0, stdout: '{"loggedIn":true}', timedOut: false };
    });
    const svc = new ClaudeCliService({ setting: () => '', home: HOME, env: {}, io: io(['/Users/me/.local/bin/claude'], ''), run: slowOnce });
    expect(await svc.check()).toMatchObject({ found: true, version: '2.1.295' });
  });

  it('check: a path that worked before is kept when a later search comes up empty, but a deleted CLI is not found', async () => {
    const files = ['/opt/custom/bin/claude'];
    let shellPath: string | null = '/opt/custom/bin';
    const machine: ResolverIo = {
      isExecutable: async (p) => files.includes(p), listDir: async () => [],
      loginShellPath: async () => ({ path: shellPath, timedOut: shellPath === null }),
    };
    const svc = new ClaudeCliService({ setting: () => '', home: HOME, env: {}, io: machine, run: run({ '--version': { code: 0, stdout: '2.1.295 (Claude Code)' }, 'auth status --json': { code: 0, stdout: '{"loggedIn":true}' } }) });
    expect(await svc.check()).toMatchObject({ found: true, path: '/opt/custom/bin/claude', source: 'login-shell' });
    shellPath = null; // the login shell now times out: the search alone would say "not found"
    expect(await svc.check()).toMatchObject({ found: true, path: '/opt/custom/bin/claude', source: 'common' });
    files.length = 0; // the CLI is really gone
    expect(await svc.check()).toMatchObject({ found: false, error: CLAUDE_CLI.notFoundMessage });
  });

  it('N9-96-05: the last good path survives an app restart (file store), and is still re-checked before use', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-claude-last-'));
    try {
      const file = join(dir, CLAUDE_CLI.lastFoundFile);
      const files = ['/opt/custom/bin/claude'];
      let shellPath: string | null = '/opt/custom/bin';
      const machine: ResolverIo = {
        isExecutable: async (p) => files.includes(p), listDir: async () => [],
        loginShellPath: async () => ({ path: shellPath, timedOut: shellPath === null }),
      };
      const ok = run({ '--version': { code: 0, stdout: '2.1.295 (Claude Code)' }, 'auth status --json': { code: 0, stdout: '{"loggedIn":true}' } });
      const first = new ClaudeCliService({ setting: () => '', home: HOME, env: {}, io: machine, run: ok, remembered: fileRemembered(file) });
      expect(await first.check()).toMatchObject({ found: true, path: '/opt/custom/bin/claude' });
      // relaunch with launchd's thin PATH: a brand-new service still finds the CLI from the stored path
      shellPath = null;
      const relaunched = new ClaudeCliService({ setting: () => '', home: HOME, env: {}, io: machine, run: ok, remembered: fileRemembered(file) });
      expect(relaunched.currentPath()).toBe('/opt/custom/bin/claude');
      expect(await relaunched.check()).toMatchObject({ found: true, path: '/opt/custom/bin/claude' });
      // a stored path that no longer runs is not trusted
      files.length = 0;
      const gone = new ClaudeCliService({ setting: () => '', home: HOME, env: {}, io: machine, run: ok, remembered: fileRemembered(file) });
      expect(await gone.check()).toMatchObject({ found: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ensure: throws the typed ClaudeNotFound error; never caches a miss; caches a hit until the setting changes', async () => {
    const files: string[] = [];
    let setting = '';
    const m = io(files, '');
    const svc = new ClaudeCliService({ setting: () => setting, home: HOME, env: {}, io: m, run: run({ '--version': { code: 0, stdout: '2.1.295 (Claude Code)' } }) });
    await expect(svc.ensure()).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound, message: CLAUDE_CLI.notFoundMessage, data: { found: false } });
    files.push('/Users/me/.local/bin/claude');
    expect(await svc.ensure()).toBe('/Users/me/.local/bin/claude'); // installed meanwhile: found on retry
    const calls = m.shellCalls.length;
    await svc.ensure();
    expect(m.shellCalls.length).toBe(calls); // cached
    files.push('/custom/claude');
    setting = '/custom/claude';
    expect(await svc.ensure()).toBe('/custom/claude');
    expect(svc.currentPath()).toBe('/custom/claude');
    expect(svc.versionOf('/custom/claude')).toBe('2.1.295'); // IDX-1736: what the driver gates `--allow-account-switch` on
    expect(svc.versionOf('/never/checked')).toBeUndefined();
  });

  it('ensure re-checks a cached path: a deleted CLI is not trusted (verifier defect 1)', async () => {
    const files = ['/a/claude'];
    const svc = new ClaudeCliService({ setting: () => '/a/claude', home: HOME, env: {}, io: io(files, ''), run: run({ '--version': { code: 0, stdout: '2.1.295' } }) });
    expect(await svc.ensure()).toBe('/a/claude');
    files.length = 0;
    await expect(svc.ensure()).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound, data: { found: false, ignoredPath: '/a/claude' } });
    files.push('/Users/me/.local/bin/claude');
    expect(await svc.ensure()).toBe('/Users/me/.local/bin/claude');
  });

  it('ensure runs a new path once: an executable that is not Claude Code is ClaudeNotFound with the reason (verifier defect 2)', async () => {
    const r = run({ '--version': { code: 1, stdout: '' } });
    const svc = new ClaudeCliService({ setting: () => '/usr/bin/false', home: HOME, env: {}, io: io(['/usr/bin/false'], ''), run: r });
    await expect(svc.ensure()).rejects.toMatchObject({ code: RpcErrorCode.ClaudeNotFound, data: { path: '/usr/bin/false', error: expect.stringMatching(/not a working Claude Code.*exit 1/) } });
    const ok = run({ '--version': { code: 0, stdout: '2.1.295' } });
    const good = new ClaudeCliService({ setting: () => '/c', home: HOME, env: {}, io: io(['/c'], ''), run: ok });
    await good.ensure();
    await good.ensure();
    expect(ok).toHaveBeenCalledTimes(1); // verified once per path
  });

  it('check with ignoreSetting = Settings ▸ Detect', async () => {
    const svc = new ClaudeCliService({ setting: () => '/custom/claude', home: HOME, env: {}, io: io(['/custom/claude', '/opt/homebrew/bin/claude'], ''), run: run({ '--version': { code: 0, stdout: '2.1.0' } }) });
    expect((await svc.check({ ignoreSetting: true })).path).toBe('/opt/homebrew/bin/claude');
    expect((await svc.check()).path).toBe('/custom/claude');
  });

  it('parses versions', () => {
    expect(parseVersion('2.1.295 (Claude Code)')).toBe('2.1.295');
    expect(parseVersion('nope')).toBeUndefined();
  });
});
