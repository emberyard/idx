import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CLI_BRIDGE, PROTOCOL_VERSION } from '@idx/protocol/config';
import { startRpcServer } from '@idx/protocol/rpc/server';
import { afterEach, describe, expect, it } from 'vitest';
import { dataRoot, hostCall, readHost } from '../src/host-client.js';
import { createBridgeServer, type BridgeCall } from '../src/server.js';

type Calls = Array<{ tool: string; args: Record<string, unknown> }>;
async function connect(reply: BridgeCall): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createBridgeServer(reply, '1.2.3').connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  return client;
}
const text = (r: unknown): string => ((r as { content: Array<{ text: string }> }).content[0])!.text;

describe('ticket 831 CLI server (fake transport)', () => {
  it('offers exactly the tools in the catalogue, with their help text', async () => {
    const c = await connect(async () => ({ ok: true, data: {} }));
    const tools = (await c.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(CLI_BRIDGE.tools.map((t) => t.name).sort());
    for (const t of tools) expect(t.description).toBe(CLI_BRIDGE.tools.find((x) => x.name === t.name)?.help);
  });

  it.each([
    ['idx_about', {}],
    ['idx_status', {}],
    ['idx_settings_list', {}],
    ['idx_settings_get', { key: 'usageTracking' }],
    ['idx_settings_set', { key: 'composerVim', value: true }],
  ])('%s forwards its arguments to the app and returns the answer', async (tool, args) => {
    const calls: Calls = [];
    const c = await connect(async (t, a) => { calls.push({ tool: t, args: a }); return { ok: true, data: { answered: t } }; });
    const r = await c.callTool({ name: tool, arguments: args });
    expect(calls).toEqual([{ tool, args }]);
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toEqual({ answered: tool });
  });

  it('shows a refusal from the app as an error with its words, and a lost connection as one too', async () => {
    const refused = await connect(async () => ({ ok: false, error: CLI_BRIDGE.copy.writeOff }));
    const r = await refused.callTool({ name: 'idx_settings_set', arguments: { key: 'composerVim', value: true } });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(CLI_BRIDGE.copy.writeOff);
    const down = await connect(async () => { throw new Error(CLI_BRIDGE.copy.notRunning); });
    const d = await down.callTool({ name: 'idx_about', arguments: {} });
    expect(d.isError).toBe(true);
    expect(text(d)).toBe(CLI_BRIDGE.copy.notRunning);
  });

  it('rejects bad arguments before anything reaches the app', async () => {
    const calls: Calls = [];
    const c = await connect(async (t, a) => { calls.push({ tool: t, args: a }); return { ok: true, data: {} }; });
    const missing = await c.callTool({ name: 'idx_settings_get', arguments: {} }).catch((e: unknown) => ({ isError: true, e }));
    const wrong = await c.callTool({ name: 'idx_settings_set', arguments: { key: 'x', value: 'yes' } }).catch((e: unknown) => ({ isError: true, e }));
    expect((missing as { isError?: boolean }).isError).toBe(true);
    expect((wrong as { isError?: boolean }).isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it('has no tool beyond the catalogue (nothing approves, answers, sends or starts)', async () => {
    const c = await connect(async () => ({ ok: true, data: {} }));
    const names = (await c.listTools()).tools.map((t) => t.name);
    for (const n of names) expect(n).toMatch(/^idx_(about|status|settings_(list|get|set))$/);
  });
});

describe('ticket 831 CLI server (real loopback to an app stand-in)', () => {
  const dirs: string[] = [];
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const c of closers.splice(0)) await c(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('reads the lockfile, connects with its token, calls mcp.call, and reports a missing app plainly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-mcp-'));
    dirs.push(root);
    expect(() => readHost(root)).toThrow(CLI_BRIDGE.copy.notRunning);
    const token = 'tokentokentokentoken1234567890';
    const seen: Array<{ tool: string; args: unknown }> = [];
    const server = await startRpcServer({ host: '127.0.0.1', port: 0, token });
    closers.push(() => server.close());
    server.handle('mcp.call', (p) => { seen.push({ tool: p.tool, args: p.args }); return { ok: true, data: { hi: 1 } }; });
    writeFileSync(join(root, 'host.json'), JSON.stringify({ pid: process.pid, port: server.port, token, version: '7.7.7', protocol: PROTOCOL_VERSION, startedAt: 1 }));
    expect(readHost(root).version).toBe('7.7.7');
    expect(await hostCall(root)('idx_status', { a: 1 })).toEqual({ ok: true, data: { hi: 1 } });
    expect(seen).toEqual([{ tool: 'idx_status', args: { a: 1 } }]);
    writeFileSync(join(root, 'host.json'), JSON.stringify({ pid: 1, port: server.port, token: 'wrongwrongwrongwrong', version: '7', protocol: PROTOCOL_VERSION, startedAt: 1 }));
    await expect(hostCall(root)('idx_about', {})).rejects.toThrow(CLI_BRIDGE.copy.notRunning);
  });

  it('picks the data folder from the flag, then the env, then the default', () => {
    expect(dataRoot([CLI_BRIDGE.dataDirFlag, '/a'], { IDX_DATA_DIR: '/b' })).toBe('/a');
    expect(dataRoot([], { IDX_DATA_DIR: '/b' })).toBe('/b');
    expect(dataRoot([], {})).toMatch(/Application Support/);
  });
});
