import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_PROCESSES } from '@idx/protocol/config';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

/**
 * Quit must close the database and drop the lock even when a later step throws, and must not wait
 * forever on a chat that is still starting.
 */
describe('host close', () => {
  const hosts: RunningHost[] = [];
  let dir: string;
  afterEach(async () => {
    for (const h of hosts.splice(0)) await h.close().catch(() => undefined);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const boot = (extra: Parameters<typeof startHost>[0] = {}) => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-close-')));
    return startHost({
      dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, log: () => undefined,
      drivers: { claude: (id) => new FakeDriver(id) },
      ...extra,
    });
  };

  it('closes the database and releases the lock when a shutdown step throws', async () => {
    const host = await boot();
    hosts.push(host);
    host.context.subsystemE.dispose = () => Promise.reject(new Error('dispose failed'));
    await expect(host.close()).rejects.toThrow('dispose failed');
    hosts.pop();
    expect(existsSync(host.paths.lockfile)).toBe(false);
    expect(existsSync(join(dir, DB_SAFETY.files.marker))).toBe(true);
    const again = await startHost({
      dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, log: () => undefined,
      drivers: { claude: (id) => new FakeDriver(id) },
    });
    hosts.push(again);
    expect(again.port).toBeGreaterThan(0);
  });

  it('does not wait out a chat that never finishes starting', async () => {
    let resumed = false;
    const host = await startHost({
      dataDir: (dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-close-')))),
      port: 0,
      eagerResume: 1,
      insecureSecrets: true,
      log: () => undefined,
      drivers: {
        claude: (id) => {
          const d = new FakeDriver(id);
          d.start = () => { resumed = true; return new Promise(() => undefined); };
          d.stop = () => new Promise(() => undefined);
          return d;
        },
      },
      register: async (ctx) => {
        const project = ctx.projects.create({ path: dir, name: 'p' });
        const session = await ctx.sessions.create({ projectId: project.id, kind: 'claude', deferStart: true });
        ctx.deps.db.prepare('UPDATE sessions SET provider_session_id = ? WHERE id = ?').run('prov-1', session.id);
      },
    });
    hosts.push(host);
    await waitFor(() => (resumed ? true : undefined), 8_000);
    const closing = Date.now();
    await host.close();
    hosts.pop();
    const took = Date.now() - closing;
    expect(took).toBeGreaterThan(CHAT_PROCESSES.eagerCloseWaitMs - 200);
    expect(took).toBeLessThan(CHAT_PROCESSES.eagerCloseWaitMs + CHAT_PROCESSES.quitStopWaitMs + 5_000);
    expect(existsSync(join(dir, 'host.json'))).toBe(false);
  }, 30_000);
});
