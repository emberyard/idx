import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_PRESENCE } from '@idx/protocol/config';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { AgentPresence } from '../src/profiles/agent-presence.js';
import { AgentUpdatesService } from '../src/agent-updates/agent-updates-service.js';
import { makeTestEnv } from './helpers.js';

/**
 * Ticket 1387 (owner: "I had Grok which I disabled"): one real off switch per agent. Off = the account stays listed (its chats keep
 * their name) but is marked off and not available; no process starts for it; it is never looked for or checked for updates.
 * Turning it on brings everything back. Real host, fake drivers, a throwaway data folder.
 */
let dataDir: string;
let host: RunningHost | null = null;
let client: RpcClient | null = null;
afterEach(async () => {
  client?.close(); client = null;
  await host?.close(); host = null;
  rmSync(dataDir, { recursive: true, force: true });
});

async function boot(presence?: AgentPresence): Promise<RpcClient> {
  dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-agent-off-')));
  const factory = (id: string) => new FakeDriver(id, { autoReply: true });
  host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, drivers: { claude: factory, grok: factory }, ...(presence ? { agentPresence: presence } : {}) });
  client = createRpcClient(new WebSocket(host.url));
  await client.ready;
  return client;
}

describe('a real off switch per agent', { timeout: 60_000 }, () => {
  it('off: listed, marked off and not available; no chat process starts; on again: everything back, the chat answers', async () => {
    const c = await boot();
    const project = await c.call('project.createSandbox', { name: 'Off proof' });
    const chat = await c.call('session.create', { projectId: project.id, kind: 'grok', profileId: 'grok', title: 'Grok chat' });
    await c.call('settings.set', { agentsOff: ['grok'] });
    const grok = (await c.call('profile.list', {})).find((p) => p.id === 'grok');
    expect(grok).toMatchObject({ available: false, off: true });
    const claude = (await c.call('profile.list', {})).find((p) => p.id === 'personal');
    expect(claude?.off).toBeUndefined();
    await expect(c.call('session.send', { id: chat.id, input: { text: 'hi' } })).rejects.toThrow(AGENT_PRESENCE.offLine('Grok'));
    // The chat is still there and readable.
    expect((await c.call('session.list', {})).find((x) => x.id === chat.id)?.title).toBe('Grok chat');
    // Switched back on: listed as before, and the chat runs.
    await c.call('settings.set', { agentsOff: [] });
    expect((await c.call('profile.list', {})).find((p) => p.id === 'grok')?.off).toBeUndefined();
    await expect(c.call('session.send', { id: chat.id, input: { text: 'hi' } })).resolves.toBeDefined();
  });

  it('switching re-sends the list at once and never probes the off agent', async () => {
    const grokProbe = vi.fn(async () => true);
    let off: string[] = [];
    const changed = vi.fn();
    const p = new AgentPresence({ probes: { grok: grokProbe, claude: async () => true }, off: (a) => off.includes(a), changed });
    off = ['grok'];
    await p.refresh();
    expect(grokProbe).not.toHaveBeenCalled();
    expect(p.state('grok')).toBe('off');
    changed.mockClear();
    off = [];
    p.switched();
    expect(changed).toHaveBeenCalled();
    await p.refresh();
    expect(grokProbe).toHaveBeenCalledTimes(1);
  });

  it('no update check for a switched-off agent', async () => {
    const env = makeTestEnv();
    try {
      const ran: string[] = [];
      const svc = new AgentUpdatesService({
        db: env.deps.db, now: () => 0, log: () => undefined, changed: () => undefined,
        off: (id) => id === 'grok',
        io: { exists: async () => false, readdir: async () => [], isExecutable: async () => false } as never,
        run: async (file: string) => { ran.push(file); return { code: 1, stdout: '', stderr: '', timedOut: false }; },
        fetchText: async () => undefined,
      });
      const rows = await svc.inventory();
      expect(rows.map((r) => r.id)).not.toContain('grok');
      expect(rows.map((r) => r.id)).toContain('claude');
    } finally { env.cleanup(); }
  });

});
