import { describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { DshCliService, type DshRun } from '../src/dsh/dsh-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets } from './helpers.js';

function machine(exes: Record<string, string>, opts: { env?: Record<string, string>; credentials?: boolean; enabled?: boolean } = {}) {
  const io: ResolverIo = { isExecutable: async (p) => p in exes, listDir: async () => [], loginShellPath: async () => ({ path: '/bin2', timedOut: false }) };
  const runs: string[] = [];
  const run: DshRun = async (file, args) => { runs.push(`${file} ${args.join(' ')}`); return { code: 0, stdout: exes[file] ?? '', timedOut: false }; };
  const seen: string[] = [];
  const svc = (setting?: string) => new DshCliService({
    setting: () => setting, enabled: () => opts.enabled === true, env: { SHELL: '/bin/zsh', ...(opts.env ?? {}) }, home: '/h', io, run,
    exists: async (p) => { seen.push(p); return opts.credentials === true; },
  });
  return { svc, runs, seen };
}

describe('DshCliService (IDX-971)', () => {
  it('finds dsh, reads its version with --version only, and reports no key without reading anything', async () => {
    const { svc, runs, seen } = machine({ '/bin2/dsh': '0.2.2-rc.1\n' });
    const c = await svc().check({});
    expect(c).toMatchObject({ found: true, path: '/bin2/dsh', version: '0.2.2-rc.1', keyFound: false, enabled: false });
    expect(runs).toEqual(['/bin2/dsh --version']);
    expect(seen).toEqual(['/h/.dsh/.credentials.yaml']);
  });
  it('a DeepSeek key in the environment, or a credentials file under DSH_HOME, counts as found (existence only)', async () => {
    expect((await machine({ '/bin2/dsh': '0.2.2-rc.1\n' }, { env: { DEEPSEEK_API_KEY: 'x' } }).svc().check({})).keyFound).toBe(true);
    const m = machine({ '/bin2/dsh': '0.2.2-rc.1\n' }, { env: { DSH_HOME: '/custom' }, credentials: true });
    expect((await m.svc().check({})).keyFound).toBe(true);
    expect(m.seen).toEqual(['/custom/.credentials.yaml']);
  });
  it('a binary that does not print a version is not dsh, and path() throws the typed not-found error', async () => {
    const { svc } = machine({ '/bin2/dsh': 'grok 1.0.67\n' });
    const c = await svc().check({});
    expect(c.found).toBe(false);
    await expect(svc().path()).rejects.toMatchObject({ code: RpcErrorCode.DshNotFound });
  });
  it('reports the Settings switch', async () => {
    expect((await machine({ '/bin2/dsh': '0.2.2-rc.1\n' }, { enabled: true }).svc().check({})).enabled).toBe(true);
  });
});

describe('DeepSeek Harness account (IDX-971)', () => {
  it('is not seeded; it exists after the switch is first turned on, and is listed only while the switch is on', () => {
    const env = makeTestEnv();
    try {
      const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
      let on = false;
      profiles.dshEnabled = () => on;
      expect(profiles.list().some((p) => p.provider === 'dsh')).toBe(false);
      profiles.ensureDshDefault();
      profiles.ensureDshDefault();
      expect(profiles.list().filter((p) => p.provider === 'dsh')).toHaveLength(1);
      expect(profiles.listPublic().some((p) => p.provider === 'dsh')).toBe(false);
      on = true;
      expect(profiles.listPublic().find((p) => p.provider === 'dsh')).toMatchObject({ id: 'dsh', kind: 'dsh-default', metered: false });
    } finally { env.cleanup(); }
  });
});
