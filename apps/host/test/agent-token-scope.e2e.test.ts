import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_RPC_SCOPE } from '@idx/protocol/config';
import { createRpcClient, RpcErrorCode, type RpcClient } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { readLock, startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-1334 proof on a REAL host (fake driver, throwaway data folder): an agent holds only its chat's scoped token. With it, it reaches the
 * agent tool call for its own chat and nothing else: not session.answerPermission, not session.setMode, not toolbox trust, not another chat,
 * not any other registered method. The full token is not in host.json.
 */
const fixture = fileURLToPath(new URL('../src/toolbox/fixture-server.mjs', import.meta.url));
let dataDir: string;
let host: RunningHost | null = null;
const clients: RpcClient[] = [];
const drivers = new Map<string, FakeDriver>();
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await host?.close(); host = null;
  rmSync(dataDir, { recursive: true, force: true });
});

async function open(url: string): Promise<RpcClient> {
  const c = createRpcClient(new WebSocket(url));
  clients.push(c);
  await c.ready;
  return c;
}
async function codeOf(p: Promise<unknown>): Promise<number | 'ok'> {
  try { await p; return 'ok'; } catch (err) { return (err as { code: number }).code; }
}

describe('IDX-1334 an agent token reaches only its own tool calls', { timeout: 60_000 }, () => {
  it('scoped token: refused on answerPermission, setMode, toolbox trust and every other method; accepted on mcp.call for its own chat only', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-scope-e2e-')));
    const factory = (id: string) => { const d = new FakeDriver(id, { autoReply: true }); drivers.set(id, d); return d; };
    host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, drivers: { claude: factory } });
    const app = await open(host.url);
    const added = await app.call('toolbox.add', { kind: 'server', name: 'ping', about: 'Answers pong', scope: 'user', command: process.execPath, args: [fixture] });
    const serverId = added.servers[0]!.id;
    await app.call('toolbox.trust', { id: serverId });
    const project = await app.call('project.createSandbox', { name: 'Scope proof' });
    const mine = await app.call('session.create', { projectId: project.id, kind: 'claude', title: 'mine' });
    const other = await app.call('session.create', { projectId: project.id, kind: 'claude', title: 'other' });
    await app.call('session.send', { id: mine.id, input: { text: 'hi' } });
    await app.call('session.send', { id: other.id, input: { text: 'hi' } });
    const env = drivers.get(mine.id)!.started!.idxServer!.env;
    const token = env.IDX_CHAT_TOKEN!;
    expect(env.IDX_CHAT_ID).toBe(mine.id);
    // What the app gave the agent holds no full token.
    expect(JSON.stringify(drivers.get(mine.id)!.started)).not.toContain(host.token);

    // The lockfile has the port, never the full token.
    const lockText = readFileSync(host.paths.lockfile, 'utf8');
    expect(lockText).not.toContain(host.token);
    // `token` is the bridge-only token (so an older build sees the host alive), never the full one.
    expect(readLock(host.paths.lockfile)?.token).toBe(readLock(host.paths.lockfile)?.bridgeToken);

    const agent = await open(`ws://127.0.0.1:${host.port}/?token=${token}&${HOST_RPC_SCOPE.chatParam}=${encodeURIComponent(mine.id)}`);
    const F = RpcErrorCode.Forbidden;
    expect(await codeOf(agent.call('session.answerPermission', { id: mine.id, permissionId: 'p1', decision: 'allow' }))).toBe(F);
    expect(await codeOf(agent.call('session.setMode', { id: mine.id, mode: 'bypass' }))).toBe(F);
    expect(await codeOf(agent.call('toolbox.trust', { id: serverId }))).toBe(F);
    expect(await codeOf(agent.call('toolbox.trustImported', {}))).toBe(F);
    expect(await codeOf(agent.call('settings.set', { mcpDangerous: true }))).toBe(F);
    expect((await app.call('session.list', { projectId: project.id })).find((x) => x.id === mine.id)?.permissionMode).not.toBe('bypass');

    // Allowed: the agent tool call, for its own chat.
    expect(await agent.call('mcp.call', { tool: 'tb_ping__ping', args: {}, caller: mine.id, callerToken: token })).toMatchObject({ ok: true, data: { text: 'pong' } });
    expect((await agent.call('toolbox.bridge', { caller: mine.id, callerToken: token })).tools.map((t) => t.name)).toContain('tb_ping__ping');
    // Refused: the same call for another chat's id.
    expect(await codeOf(agent.call('mcp.call', { tool: 'tb_ping__ping', args: {}, caller: other.id, callerToken: token }))).toBe(F);
    // Its token does not open a connection as the other chat.
    await expect(open(`ws://127.0.0.1:${host.port}/?token=${token}&${HOST_RPC_SCOPE.chatParam}=${encodeURIComponent(other.id)}`)).rejects.toThrow();

    // Every method this real host registered: refused to the agent unless on the allowlist (a method added later is refused by default).
    const registered = host.context.server.registered();
    expect(registered.length).toBeGreaterThan(100);
    for (const m of registered) {
      if (HOST_RPC_SCOPE.scopedMethods.includes(m)) continue;
      expect(await codeOf(agent.call(m as never, {} as never)), m).toBe(F);
    }
    // The app's own full token still reaches them.
    expect(await codeOf(app.call('session.setMode', { id: other.id, mode: 'ask' }))).toBe('ok');
  });
});
