import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KIMI_CLI } from '@idx/protocol/config';
import { KimiCliService, type KimiRun } from '../src/kimi/kimi-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'idx-kimi-svc-')); dirs.push(d); return d; };
const io = (files: string[]): ResolverIo => ({
  isExecutable: async (p) => files.includes(p),
  listDir: async () => [],
  loginShellPath: async () => ({ path: null, timedOut: false }),
});
const run = (stdout: string, code = 0): KimiRun => async () => ({ code, stdout, timedOut: false });

describe('KimiCliService', () => {
  it('finds kimi in its install folder, reads the version, and says not signed in when Kimi holds no login or key', async () => {
    const home = tmp();
    const bin = join(home, '.kimi-code/bin/kimi');
    const data = tmp();
    const svc = new KimiCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: run('0.20.1\n'), dataHome: data });
    const c = await svc.check({ profileEnv: {} });
    expect(c).toMatchObject({ found: true, path: bin, version: '0.20.1', binary: 'kimi', signedIn: false });
    expect(c.signInHint).toBe(KIMI_CLI.signInHint('kimi'));
    expect(await svc.path()).toBe(bin);
  });

  it('signed in = a saved login file or a provider key in config.toml (presence only)', async () => {
    const data = tmp();
    const svc = new KimiCliService({ setting: () => undefined, env: {}, home: tmp(), io: io([]), run: run(''), dataHome: data });
    expect(await svc.signedIn()).toBe(false);
    writeFileSync(join(data, 'config.toml'), '[providers.x]\ntype = "kimi"\napi_key = "sk-not-read"\n');
    expect(await svc.signedIn()).toBe(true);
    writeFileSync(join(data, 'config.toml'), '[providers.x]\ntype = "kimi"\n');
    expect(await svc.signedIn()).toBe(false);
    mkdirSync(join(data, 'credentials'));
    writeFileSync(join(data, 'credentials', 'kimi-code.json'), '{}');
    expect(await svc.signedIn()).toBe(true);
  });

  it('not found: a typed KimiNotFound with the install hint, and a binary that prints no version is not Kimi', async () => {
    const home = tmp();
    const svc = new KimiCliService({ setting: () => undefined, env: {}, home, io: io([]), run: run(''), dataHome: tmp() });
    await expect(svc.path()).rejects.toMatchObject({ message: KIMI_CLI.notFoundMessage });
    const bin = join(home, '.kimi-code/bin/kimi');
    const bad = new KimiCliService({ setting: () => undefined, env: {}, home, io: io([bin]), run: run('hello'), dataHome: tmp() });
    const c = await bad.check({ profileEnv: {} });
    expect(c.found).toBe(false);
    expect(c.error).toMatch(/not a working Kimi CLI/);
  });
});
