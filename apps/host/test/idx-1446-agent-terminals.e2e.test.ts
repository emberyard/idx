import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { CHAT_PROCESSES } from '@idx/protocol/config';
import { FakePty } from '@idx/salvage-pty/testing';
import { startHost, type RunningHost } from '../src/index.js';
import { hermeticClis, hermeticWhich, waitFor } from './helpers.js';

let dataDir: string;
let host: RunningHost | undefined;
let client: RpcClient | undefined;
const simEnv = CHAT_PROCESSES.envBudgetSimFile;
const before = process.env[simEnv];
const P = '11111111-1111-4111-8111-111111111111';

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-e2e-1446-'))); FakePty.reset(); });
afterEach(async () => {
  client?.close();
  await host?.close();
  host = undefined;
  if (before === undefined) delete process.env[simEnv]; else process.env[simEnv] = before;
  rmSync(dataDir, { recursive: true, force: true });
});

/** The real host on a pretend 8 GB Mac (sim file), PTYs faked. */
async function boot(pressure: 'normal' | 'critical'): Promise<RpcClient> {
  const sim = join(dataDir, 'sim.json');
  writeFileSync(sim, JSON.stringify({ system: { totalMb: 8192, availableMb: pressure === 'critical' ? 1024 : 3584, perChatMb: 500, cpuCount: 8, pressure } }));
  process.env[simEnv] = sim;
  host = await startHost({ dataDir, eagerResume: 0, ...hermeticClis(), log: () => undefined, subsystemE: { spawn: FakePty.spawn, exec: async () => {}, geminiWhich: hermeticWhich } });
  client = createRpcClient(new WebSocket(host.url));
  await client.ready;
  return client;
}
const claudeTab = (id: string) => ({ terminalId: id, projectId: P, cwd: dataDir, cols: 100, rows: 30, launch: { type: 'claude' as const } });

describe('IDX-1446: Claude terminals count in the live limit (real host)', () => {
  it('two Claude terminals on an 8 GB Mac take 2 of its 3 places; a plain shell takes none', async () => {
    const c = await boot('normal');
    expect((await c.call('processes.list', {})).maxLive).toBe(3);
    await c.call('terminal.open', { terminalId: 'sh', projectId: P, cwd: dataDir, cols: 100, rows: 30 });
    await c.call('terminal.open', claudeTab('c1'));
    await c.call('terminal.open', claudeTab('c2'));
    const r = await c.call('processes.list', {});
    expect(r.maxLive).toBe(1);
    expect(r.budget.agentTerminals).toBe(2);
  });

  it('at critical memory with the limit full, a new Claude terminal sends one low-memory warning and still opens', async () => {
    const c = await boot('critical');
    const lows: Array<{ agents: number; maxLive: number }> = [];
    c.on('memory.low', (e) => lows.push(e));
    await c.call('terminal.open', claudeTab('c1')); // 0 agents running: no warning
    expect(lows).toEqual([]);
    const r = await c.call('terminal.open', claudeTab('c2')); // 1 running, limit 1
    expect(r.reattached).toBe(false);
    await waitFor(() => (lows.length > 0 ? true : undefined));
    expect(lows).toEqual([{ agents: 1, maxLive: 1 }]);
    await c.call('terminal.open', claudeTab('c3')); // inside the cooldown: no second warning
    await c.call('terminal.open', claudeTab('c2')); // a reattach is not a start
    expect(lows).toHaveLength(1);
    expect(FakePty.spawned).toHaveLength(3);
  });

  it('a plain shell at critical memory never warns (it starts no agent)', async () => {
    const c = await boot('critical');
    const lows: unknown[] = [];
    c.on('memory.low', (e) => lows.push(e));
    await c.call('terminal.open', claudeTab('c1'));
    await c.call('terminal.open', { terminalId: 'sh', projectId: P, cwd: dataDir, cols: 100, rows: 30 });
    await new Promise((r) => setTimeout(r, 50));
    expect(lows).toEqual([]);
  });
});
