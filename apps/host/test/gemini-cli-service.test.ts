import { describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { GeminiCliService } from '../src/gemini/gemini-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';

/** A machine with these executables; the login shell's PATH is `/nvm/bin`. */
function machine(exes: string[], settings: Record<string, string> = {}, agySignedIn = true) {
  const io: ResolverIo = {
    isExecutable: async (p) => exes.includes(p),
    listDir: async () => [],
    loginShellPath: async () => ({ path: '/nvm/bin', timedOut: false }),
  };
  const runs: string[] = [];
  const agyRuns: string[] = [];
  const svc = (setting?: string) => new GeminiCliService({
    setting: () => setting, env: { SHELL: '/bin/zsh' }, home: '/h', io,
    run: async (file) => { runs.push(file); return { code: 0, stdout: '0.63.0\n', timedOut: false }; },
    readText: async (p) => { if (p in settings) return settings[p]!; throw new Error('ENOENT'); },
    // A fake agy: never the real one (it would start Google's sign-in when signed out).
    agyRun: async (file, args) => {
      agyRuns.push(`${file} ${args.join(' ')}`);
      if (args[0] === '--version') return { code: 0, stdout: '1.3.3\n', stderr: '' };
      return agySignedIn ? { code: 0, stdout: '[{"slug":"m1"}]', stderr: '' }
        : { code: 1, stdout: '', stderr: 'Error: Please sign in to view available models. Launch the CLI without arguments to sign in.' };
    },
  });
  return { svc, runs, agyRuns };
}

describe('GeminiCliService (IDX-38)', () => {
  it('finds gemini on the login-shell PATH and reports version + sign-in', async () => {
    const { svc } = machine(['/nvm/bin/gemini']);
    const c = await svc().check({ profileEnv: { GEMINI_API_KEY: 'k' } });
    expect(c).toMatchObject({ found: true, path: '/nvm/bin/gemini', source: 'login-shell', version: '0.63.0', auth: 'api-key', agyFound: false });
  });

  it('honours the Settings path and reports a bad one', async () => {
    const { svc } = machine(['/opt/g/gemini', '/nvm/bin/gemini']);
    expect(await svc('/opt/g/gemini').check({ profileEnv: {} })).toMatchObject({ path: '/opt/g/gemini', source: 'setting' });
    expect(await svc('/nope').check({ profileEnv: {} })).toMatchObject({ path: '/nvm/bin/gemini', ignoredPath: '/nope' });
  });

  it('chooses ACP when signed in, the agy terminal when only agy can sign in, else ACP to explain', async () => {
    expect(await machine(['/nvm/bin/gemini', '/nvm/bin/agy']).svc().choose({ GEMINI_API_KEY: 'k' })).toBe('acp');
    expect(await machine(['/nvm/bin/gemini', '/nvm/bin/agy'], { '/h/.gemini/settings.json': '{"security":{"auth":{"selectedType":"oauth-personal"}}}' }).svc().choose({})).toBe('acp');
    expect(await machine(['/nvm/bin/gemini', '/nvm/bin/agy']).svc().choose({})).toBe('terminal');
    expect(await machine(['/nvm/bin/gemini']).svc().choose({})).toBe('acp');
    expect(await machine(['/nvm/bin/agy']).svc().choose({})).toBe('terminal');
  });

  it('IDX-70 terms gate: agy runs in the chat view only for a business sign-in; an API key still wins', async () => {
    const both = ['/nvm/bin/gemini', '/nvm/bin/agy'];
    expect(await machine(both).svc().choose({ IDX_AGY_ACCOUNT: 'business' })).toBe('agy-stream');
    expect(await machine(['/nvm/bin/agy']).svc().choose({ IDX_AGY_ACCOUNT: 'business' })).toBe('agy-stream');
    expect(await machine(['/nvm/bin/agy']).svc().choose({ AGY_ADC_AUTH: 'true' })).toBe('agy-stream');
    expect(await machine(both).svc().choose({ IDX_AGY_ACCOUNT: 'business', GEMINI_API_KEY: 'k' })).toBe('acp');
    // A personal login (no declaration, or any other value) stays in the terminal.
    expect(await machine(['/nvm/bin/agy']).svc().choose({})).toBe('terminal');
    expect(await machine(['/nvm/bin/agy']).svc().choose({ IDX_AGY_ACCOUNT: 'personal' })).toBe('terminal');
    // Business declared but agy missing: gemini decides.
    expect(await machine(['/nvm/bin/gemini']).svc().choose({ IDX_AGY_ACCOUNT: 'business' })).toBe('acp');
  });

  it('IDX-70 pre-flight reports agy version, where its chats open, and sign-in (via `agy models`, never a sign-in flow)', async () => {
    const m = machine(['/nvm/bin/agy'], {}, false);
    // IDX-275: a terminal-hosted agy is checked locally (`--version` only): `agy models` talks to Google, so it runs for a business chat only.
    expect((await m.svc().check({ profileEnv: {} })).agy).toEqual({ path: '/nvm/bin/agy', version: '1.3.3', where: 'terminal' });
    expect(m.agyRuns).toEqual(['/nvm/bin/agy --version']);
    const b = machine(['/nvm/bin/agy']);
    expect((await b.svc().check({ profileEnv: { IDX_AGY_ACCOUNT: 'business' } })).agy).toEqual({ path: '/nvm/bin/agy', version: '1.3.3', where: 'chat', signedIn: true });
    expect((await machine(['/nvm/bin/gemini']).svc().check({ profileEnv: {} })).agy).toBeUndefined();
  });

  it('throws GeminiNotFound with the failed check when nothing can run Gemini', async () => {
    const { svc } = machine([]);
    await expect(svc().ensure()).rejects.toMatchObject({ code: RpcErrorCode.GeminiNotFound, data: { found: false, agyFound: false } });
    await expect(svc().path()).rejects.toMatchObject({ code: RpcErrorCode.GeminiNotFound });
    await expect(machine(['/nvm/bin/agy']).svc().ensure()).resolves.toBeUndefined();
  });
});

describe('geminiRun', () => {
  it('runs a `#!/usr/bin/env node` CLI even when PATH lacks node (Finder launch)', async () => {
    const { geminiRun } = await import('../src/gemini/gemini-cli-service.js');
    const { mkdtempSync, writeFileSync, chmodSync, symlinkSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(`${tmpdir()}/idx-gemini-run-`);
    symlinkSync(process.execPath, `${dir}/node`);
    writeFileSync(`${dir}/gemini`, '#!/usr/bin/env node\nconsole.log("0.63.0")\n');
    chmodSync(`${dir}/gemini`, 0o755);
    const saved = process.env.PATH;
    process.env.PATH = '/usr/bin:/bin';
    try {
      expect(await geminiRun(`${dir}/gemini`, ['--version'], 10_000)).toMatchObject({ code: 0, stdout: '0.63.0\n' });
    } finally { process.env.PATH = saved; }
  });
});
