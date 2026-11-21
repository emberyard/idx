import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { migrations } from '../src/db/database.js';
import { AgentUpdatesService, type Runner } from '../src/agent-updates/agent-updates-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

/** A copy of one agent under a prefix. The machine's own agents are never looked up and nothing is fetched. */
describe('agent updater against a prefix copy', () => {
  let env: TestEnv;
  afterEach(() => env?.cleanup());

  it('shows Gemini behind, updates only the copy, and the version rises', async () => {
    env = makeTestEnv();
    const root = join(env.root, 'prefix');
    const bin = join(root, 'bin', 'gemini');
    mkdirSync(join(root, 'bin'), { recursive: true });
    writeFileSync(bin, '#!/bin/sh\n');
    chmodSync(bin, 0o755);
    writeFileSync(join(root, 'latest.txt'), '0.70.0\n');
    let version = '0.68.0';
    let fetched = 0;
    const calls: string[] = [];
    const run: Runner = async (file, args) => {
      calls.push([file, ...args].join(' '));
      expect(file.startsWith(`${root}/`), file).toBe(true);
      if (args[0] === '--version') return { code: 0, stdout: `gemini ${version}\n`, stderr: '', timedOut: false };
      if (args[0] === 'update') { version = '0.70.0'; return { code: 0, stdout: '', stderr: '', timedOut: false }; }
      return { code: 1, stdout: '', stderr: 'unexpected', timedOut: false };
    };
    const db = new Database(':memory:');
    for (const m of migrations) db.exec(m);
    const svc = new AgentUpdatesService({
      db: db as never, now: () => 1_000, log: () => undefined, changed: () => undefined, home: '/h', env: {}, run,
      fetchText: async () => { fetched += 1; return undefined; },
      io: { isExecutable: async () => { throw new Error('looked up the real agent'); }, listDir: async () => { throw new Error('looked up the real agent'); }, loginShellPath: async () => { throw new Error('looked up the real agent'); } },
      writable: async () => true, schedule: false,
      prefix: { root, id: 'gemini', name: 'Gemini copy' },
    });
    const rows = await svc.inventory();
    expect(rows).toEqual([expect.objectContaining({ id: 'gemini', name: 'Gemini copy', installed: '0.68.0', latest: '0.70.0', state: 'behind', canUpdate: true })]);
    expect(fetched).toBe(0);
    await svc.run({ ids: ['gemini'] });
    for (let i = 0; i < 50 && svc.state().running; i++) await new Promise((r) => setTimeout(r, 5));
    expect(svc.state().rows[0]).toMatchObject({ id: 'gemini', status: 'updated', installed: '0.70.0' });
    expect(calls.some((c) => c === `${bin} update`)).toBe(true);
    expect(fetched).toBe(0);
    db.close();
  });
});
