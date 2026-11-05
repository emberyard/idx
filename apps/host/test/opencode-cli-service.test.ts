import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OPENCODE_CLI } from '@idx/protocol/config';
import { OpenCodeCliService, type OpenCodeRun } from '../src/opencode/opencode-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'idx-opencode-svc-')); dirs.push(d); return d; };
const io = (files: string[]): ResolverIo => ({
  isExecutable: async (p) => files.includes(p),
  listDir: async () => [],
  loginShellPath: async () => ({ path: null, timedOut: false }),
});
const run = (stdout: string, code = 0): OpenCodeRun => async () => ({ code, stdout, timedOut: false });

describe('OpenCodeCliService', () => {
  it('finds opencode in its install folder and reads the version line ("opencode v2.2.5")', async () => {
    const home = tmp();
    const bin = join(home, '.opencode/bin/opencode');
    const svc = new OpenCodeCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: run('opencode v2.2.5\n') });
    const c = await svc.check({ profileEnv: {} });
    expect(c).toMatchObject({ found: true, path: bin, version: '2.2.5', binary: 'opencode' });
    expect(c.signedIn).toBeUndefined(); // free models need no sign-in; nothing is claimed
    expect(await svc.path()).toBe(bin);
  });

  it('not found: a typed OpenCodeNotFound with the install hint, and a binary that prints no version is not OpenCode', async () => {
    const home = tmp();
    const svc = new OpenCodeCliService({ setting: () => undefined, env: {}, home, io: io([]), run: run('') });
    await expect(svc.path()).rejects.toMatchObject({ message: OPENCODE_CLI.notFoundMessage });
    const bin = join(home, '.opencode/bin/opencode');
    const bad = new OpenCodeCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: run('hello') });
    const c = await bad.check({ profileEnv: {} });
    expect(c.found).toBe(false);
    expect(c.error).toMatch(/not a working OpenCode CLI/);
  });
});
