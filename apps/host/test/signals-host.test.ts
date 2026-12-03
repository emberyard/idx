import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRpcClient } from '@idx/protocol/rpc';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { SIGNALS } from '@idx/protocol/config-signals';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { startHost, type RunningHost } from '../src/start-host.js';

let host: RunningHost | undefined;
let dir = '';
afterEach(async () => { await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });

const start = async (signals: NonNullable<Parameters<typeof startHost>[0]>['signals']) => {
  dir = mkdtempSync(join(tmpdir(), 'idx-signals-host-'));
  host = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, drivers: { claude: (id) => new FakeDriver(id) }, signals });
  const client = createRpcClient(new WebSocket(host.url));
  await client.ready;
  return client;
};
const sentDocs: unknown[] = [];
const sender = async (doc: unknown): Promise<boolean> => { sentDocs.push(doc); return true; };

describe('ticket 1583: the host wiring of the anonymous counts', () => {
  it('a test host is off by default (fake driver / unpackaged): nothing is pending and no file is written', async () => {
    const client = await start({ send: sender, timers: false, env: {} });
    await client.call('signals.feature', { id: 'files' });
    expect(await client.call('signals.pending', {})).toEqual({ on: false, doc: null });
    expect(existsSync(join(dir, SIGNALS.file))).toBe(false);
  });

  it('when on: features and usage events are counted; the Settings switch turns it off and deletes the file; the setting is hidden from tools', async () => {
    const client = await start({ send: sender, timers: false, channel: 'stable', fakeDriver: false, env: {} });
    await client.call('signals.feature', { id: 'files' });
    await client.call('usage.event', { kind: 'open', featureId: 'panel.terminal' });
    const pending = await client.call('signals.pending', {});
    expect(pending.on).toBe(true);
    expect(pending.doc?.features).toMatchObject({ files: 1, terminal: 1 });
    await expect(client.call('signals.feature', { id: 'a-project-name' } as never)).rejects.toThrow();
    await client.call('settings.set', { usageSignals: false } as never);
    expect(await client.call('signals.pending', {})).toEqual({ on: false, doc: null });
    expect(existsSync(join(dir, SIGNALS.file))).toBe(false);
    expect(sentDocs).toHaveLength(0);
  });
});
