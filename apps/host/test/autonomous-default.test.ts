import { createRpcClient } from '@idx/protocol/rpc';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { startHost, type RunningHost } from '../src/start-host.js';

let host: RunningHost | undefined;
let dir = '';
afterEach(async () => { await host?.close(); host = undefined; rmSync(dir, { recursive: true, force: true }); });

const boot = (autonomousDefault: boolean) => startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, autonomousDefault, drivers: { claude: (id) => new FakeDriver(id) } });
const ask = async (h: RunningHost) => {
  const c = createRpcClient(new WebSocket(h.url));
  await c.ready;
  const out = { safety: await c.call('safety.get', {}), settings: await c.call('settings.get', {}) };
  c.close?.();
  return out;
};

describe('Autonomous is the default for a brand-new install only (IDX-742)', () => {
  it('a new data folder starts in Autonomous; the next start changes nothing; an existing install is never flipped', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-auto-'));
    host = await boot(true);
    let r = await ask(host);
    expect(r.safety).toMatchObject({ alwaysBypass: true, alwaysBypassIntroduced: true, imported: false });
    expect(r.settings).toMatchObject({ autonomousStart: true, autonomousOffer: 'yes' });
    await host.close();
    // the person turned it off; a restart must not turn it back on
    host = await boot(false);
    const c = createRpcClient(new WebSocket(host.url));
    await c.ready;
    await c.call('safety.set', { alwaysBypass: false });
    await c.call('safety.import', {});
    c.close?.();
    await host.close();
    host = await boot(true);
    r = await ask(host);
    expect(r.safety.alwaysBypass).toBe(false);
  });

  it('off unless the real entry asks for it (tests and live runs keep the old default)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-auto-'));
    host = await boot(false);
    const r = await ask(host);
    expect(r.safety.alwaysBypass).toBe(false);
    expect(r.settings.autonomousStart).toBeUndefined();
  });
});
