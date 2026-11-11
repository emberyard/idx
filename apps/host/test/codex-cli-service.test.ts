import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CODEX_CLI } from '@idx/protocol/config';
import { CodexCliService, type CodexRun } from '../src/codex/codex-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'idx-codex-svc-')); dirs.push(d); return d; };
const io = (files: string[]): ResolverIo => ({ isExecutable: async (p) => files.includes(p), listDir: async () => [], loginShellPath: async () => ({ path: null, timedOut: false }) });
/** A fake `codex`: `--version` prints the version line, `login status` exits with `loginCode`. Every call is recorded. */
function fake(version: string, loginCode: number | null, calls: string[][] = []): CodexRun {
  return async (_file, args) => {
    calls.push([...args]);
    if (args[0] === '--version') return { code: 0, stdout: `codex-cli ${version}\n`, timedOut: false };
    if (args.join(' ') === 'login status') return loginCode === null ? { code: null, stdout: '', timedOut: true } : { code: loginCode, stdout: loginCode === 0 ? 'Logged in using ChatGPT\n' : 'Not logged in\n', timedOut: false };
    return { code: 127, stdout: '', timedOut: false };
  };
}

describe('CodexCliService', () => {
  it('finds codex, reads the version and says signed in when `codex login status` exits 0', async () => {
    const home = tmp();
    const bin = join(home, '.local/bin/codex');
    const calls: string[][] = [];
    const svc = new CodexCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: fake('0.167.1', 0, calls) });
    const c = await svc.check({ profileEnv: {} });
    expect(c).toMatchObject({ found: true, path: bin, version: '0.167.1', binary: 'codex', signedIn: true });
    expect(c.signInHint).toBeUndefined();
    expect(await svc.signedIn()).toBe(true);
  });

  it('signed out (non-zero): the hint says to run `codex login` in a terminal; IDX itself never runs it', async () => {
    const home = tmp();
    const bin = join(home, '.local/bin/codex');
    const calls: string[][] = [];
    const svc = new CodexCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: fake('0.167.1', 1, calls) });
    const c = await svc.check({ profileEnv: {} });
    expect(c).toMatchObject({ found: true, signedIn: false, signInHint: CODEX_CLI.signInHint('codex') });
    expect(c.signInHint).toContain('codex login');
    // only read-only commands ever ran: `--version` and `login status`, never `login`, `logout` or an app-server
    for (const a of calls) expect([['--version'], ['login', 'status']]).toContainEqual(a);
  });

  it('cannot tell (status timed out): signedIn is left out, not guessed', async () => {
    const home = tmp();
    const bin = join(home, '.local/bin/codex');
    const svc = new CodexCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: fake('0.167.1', null) });
    const c = await svc.check({ profileEnv: {} });
    expect(c.found).toBe(true);
    expect(c).not.toHaveProperty('signedIn');
  });

  it('a build older than the schema IDX was built against is marked tooOld and no sign-in check runs', async () => {
    const home = tmp();
    const bin = join(home, '.local/bin/codex');
    const calls: string[][] = [];
    const svc = new CodexCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: fake('0.150.0', 0, calls) });
    const c = await svc.check({ profileEnv: {} });
    expect(c).toMatchObject({ found: true, tooOld: true, error: expect.stringContaining('Update Codex to use it in IDX') });
    expect(calls).toEqual([['--version']]);
  });

  it('not found: a typed CodexNotFound with the install hint; a binary that prints no version is not Codex', async () => {
    const home = tmp();
    const svc = new CodexCliService({ setting: () => undefined, env: {}, home, io: io([]), run: fake('0.167.1', 0) });
    await expect(svc.path()).rejects.toMatchObject({ message: CODEX_CLI.notFoundMessage });
    const bin = join(home, '.local/bin/codex');
    const bad = new CodexCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: async () => ({ code: 0, stdout: 'hello', timedOut: false }) });
    const c = await bad.check({ profileEnv: {} });
    expect(c.found).toBe(false);
    expect(c.error).toMatch(/not a working Codex CLI/);
  });
});
