import { describe, expect, it } from 'vitest';
import { GROK_CLI } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { GrokCliService } from '../src/grok/grok-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';

/** A machine with these executables; the login shell's PATH is `/gb/bin`. `saved` = a saved Grok login exists (never opened). */
function machine(exes: string[], opts: { saved?: boolean; version?: string; hostEnv?: Record<string, string> } = {}) {
  const io: ResolverIo = { isExecutable: async (p) => exes.includes(p), listDir: async () => [], loginShellPath: async () => ({ path: '/gb/bin', timedOut: false }) };
  const runs: Array<{ file: string; args: readonly string[] }> = [];
  const checked: string[] = [];
  const svc = (setting?: string) => new GrokCliService({
    setting: () => setting, env: { SHELL: '/bin/zsh', ...(opts.hostEnv ?? {}) }, home: '/h', io,
    run: async (file, args) => { runs.push({ file, args }); return { code: opts.version === 'bad' ? 1 : 0, stdout: opts.version === 'bad' ? '' : `grok ${opts.version ?? '0.2.99'}\n`, timedOut: false }; },
    exists: async (p) => { checked.push(p); return opts.saved === true && p === '/h/.grok/auth.json'; },
  });
  return { svc, runs, checked };
}

describe('GrokCliService (IDX-458)', () => {
  it('finds grok on the login-shell PATH and reports its version', async () => {
    const { svc, runs } = machine(['/gb/bin/grok']);
    expect(await svc().check({})).toMatchObject({ found: true, path: '/gb/bin/grok', source: 'login-shell', version: '0.2.99', auth: 'none' });
    expect(runs.every((r) => r.args.join(' ') === '--version')).toBe(true); // nothing but --version ever runs here
  });

  it('a saved login is detected by its file existing; the file is only stat-ed, never opened', async () => {
    const { svc, checked } = machine(['/gb/bin/grok'], { saved: true });
    expect(await svc().check({})).toMatchObject({ auth: 'login' });
    expect(checked).toEqual(['/h/.grok/auth.json']);
  });

  it('XAI_API_KEY counts as signed in and the file is not even looked for', async () => {
    const { svc, checked } = machine(['/gb/bin/grok']);
    expect(await svc().check({ profileEnv: { XAI_API_KEY: 'x' } })).toMatchObject({ auth: 'api-key' });
    expect(checked).toEqual([]);
  });

  it('honours the Settings path and reports a bad one', async () => {
    const { svc } = machine(['/opt/g/grok', '/gb/bin/grok']);
    expect(await svc('/opt/g/grok').check({})).toMatchObject({ path: '/opt/g/grok', source: 'setting' });
    expect((await svc('/nope').check({})).path).toBe('/gb/bin/grok');
  });

  it('missing: found false, the install command in the message, and ensure/path throw GrokNotFound carrying the check', async () => {
    const { svc } = machine([]);
    const c = await svc().check({});
    expect(c).toMatchObject({ found: false });
    expect(c.error).toContain(GROK_CLI.installCommand);
    for (const call of [() => svc().ensure(), () => svc().path()]) {
      await expect(call()).rejects.toMatchObject({ code: RpcErrorCode.GrokNotFound, data: { found: false } });
    }
  });

  it('a binary that does not answer --version like Grok is not usable', async () => {
    const { svc } = machine(['/gb/bin/grok'], { version: 'bad' });
    expect(await svc().usablePath()).toBeNull();
    expect(await svc().check({})).toMatchObject({ found: false, error: expect.stringContaining('not a working Grok') });
  });
});
