import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CLI_BRIDGE, PROTOCOL_VERSION } from '@idx/protocol/config';
import { SCOPED_REFUSED_TOOLS } from '@idx/protocol/config-control';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import { startRpcServer } from '@idx/protocol/rpc/server';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dataRoot, hostCall, hostCallTimeoutMs, readHost } from '../src/host-client.js';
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
/** Minimal valid arguments for each tool (forwarding checks). */
const MIN: Record<string, Record<string, unknown>> = {
  idx_settings_get: { key: 'composerVim' }, idx_settings_set: { key: 'composerVim', value: true }, idx_settings_reset: { key: 'composerVim' },
  idx_chat_status: { chatId: 'c1' }, idx_chat_wait: { chatId: 'c1' }, idx_alerts_set: { deviceId: 'd1', enabled: true }, idx_undo: { changeId: 'x' }, idx_chat_open: { chatId: 'c1' }, idx_chat_attach: { chatId: 'c1', attachments: ['u1:p0'] },
  idx_chat_create: { projectId: '11111111-1111-4111-8111-111111111111', cli: 'claude' }, idx_chat_send: { chatId: 'c1', text: 'hi' }, idx_chat_interrupt: { chatId: 'c1' },
  idx_chat_pin: { chatId: 'c1', pinned: true }, idx_chat_put_away: { chatId: 'c1' }, idx_chat_bring_back: { chatId: 'c1' }, idx_chat_move: { chatId: 'c1', sectionId: null },
  idx_project_pin: { projectId: '11111111-1111-4111-8111-111111111111', pinned: true }, idx_project_order: { projectIds: ['11111111-1111-4111-8111-111111111111'] }, idx_project_rename: { projectId: '11111111-1111-4111-8111-111111111111', name: 'n' },
  idx_project_colour: { projectId: '11111111-1111-4111-8111-111111111111', colour: 2 }, idx_sidebar_fold: { id: 'nextUp', open: true }, idx_sidebar_projects_fold: { open: false },
  idx_chat_archive: { chatId: 'c1' }, idx_chat_dismiss_error: { chatId: 'c1' }, idx_chat_rename: { chatId: 'c1', title: 't' }, idx_chat_set: { chatId: 'c1', mode: 'plan' }, idx_job_stop: { chatId: 'c1' }, idx_running_stop: { jobId: 'task:a' },
  idx_approval_answer: { chatId: 'c1', approvalId: 'p1', decision: 'allow' },
  idx_browser: { op: 'read' },
  idx_files_list: { path: 'src' }, idx_file_read: { path: 'README.md' }, idx_file_reveal: { path: 'src/a.ts' },
  idx_chats_search: { query: 'rotis' }, idx_chats_read: { id: '12' },
  idx_search: { query: 'certificate' }, idx_read_chat: { chatId: 'c1' },
  idx_memory_propose: { scope: 'user', text: 'Prefers dark theme' }, idx_worker_start: { cli: 'gemini', task: 'Write ok' }, idx_worker_stop: { workerId: 'w1' }, idx_worker_note: { workerId: 'w1', text: 'look left' }, idx_worker_bring_in: { workerId: 'w1' }, idx_worker_review: { chatId: 'c1' },
  idx_ask_update: { id: 'a1' }, idx_decision_note: { text: 'never deploy on Fridays', who: 'person_said' }, idx_worker_set: { workerId: 'w1' },
  idx_team_lead: { projectId: '11111111-1111-4111-8111-111111111111' },
  idx_work_add: { title: 'Ship it' }, idx_work_update: { id: 'w1', closed: true }, idx_work_find: { query: 'ship' },
};

describe('IDX-932 CLI server (fake transport)', () => {
  it('offers exactly the catalogue, in order, with title, help, a strict input schema and honest hints', async () => {
    const c = await connect(async () => ({ ok: true, data: {} }));
    const tools = (await c.listTools()).tools;
    expect(tools.map((t) => t.name)).toEqual(CONTROL_TOOLS.map((t) => t.name).filter((n) => !SCOPED_REFUSED_TOOLS.includes(n)));
    for (const t of tools) {
      const def = CONTROL_TOOLS.find((x) => x.name === t.name)!;
      expect(t.description).toBe(def.help);
      expect(t.title).toBe(def.title);
      expect(t.inputSchema.additionalProperties, t.name).toBe(false);
      expect(t.annotations).toMatchObject({ readOnlyHint: def.effect === 'read', destructiveHint: def.effect === 'dangerous', idempotentHint: def.idempotent, openWorldHint: false });
      const own = z.toJSONSchema(def.input, { io: 'input' }) as { properties?: object; required?: string[] };
      expect(Object.keys(t.inputSchema.properties ?? {}), t.name).toEqual(Object.keys(own.properties ?? {}));
      expect(t.inputSchema.required ?? [], t.name).toEqual(own.required ?? []);
    }
  });

  it.each(CONTROL_TOOLS.filter((t) => !SCOPED_REFUSED_TOOLS.includes(t.name)).map((t) => [t.name]))('%s forwards its arguments to the app and returns structured content and text', async (tool) => {
    const calls: Calls = [];
    const c = await connect(async (t, a) => { calls.push({ tool: t, args: a }); return { ok: true, data: { answered: t } }; });
    const args = MIN[tool] ?? {};
    const r = await c.callTool({ name: tool, arguments: args });
    expect(calls).toEqual([{ tool, args }]);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ answered: tool });
    expect(JSON.parse(text(r))).toEqual({ answered: tool });
  });

  it('a refusal from the app is isError with its words and a code; a lost connection says the app is not running', async () => {
    const refused = await connect(async () => ({ ok: false, error: 'off in Settings', code: 'switch_off' }));
    const r = await refused.callTool({ name: 'idx_settings_set', arguments: { key: 'composerVim', value: true } });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe('off in Settings');
    expect(r.structuredContent).toEqual({ error: { code: 'switch_off', message: 'off in Settings' } });
    const limited = await connect(async () => ({ ok: false, error: 'slow down', code: 'rate_limited', retryAfterMs: 5000 }));
    expect((await limited.callTool({ name: 'idx_status', arguments: {} })).structuredContent).toEqual({ error: { code: 'rate_limited', message: 'slow down', retryAfterMs: 5000 } });
    const down = await connect(async () => { throw new Error(CLI_BRIDGE.copy.notRunning); });
    const d = await down.callTool({ name: 'idx_about', arguments: {} });
    expect(d.isError).toBe(true);
    expect(text(d)).toBe(CLI_BRIDGE.copy.notRunning);
    expect(d.structuredContent).toMatchObject({ error: { code: 'not_running' } });
  });

  it('rejects bad arguments (missing, wrong type, unknown field, too long) before anything reaches the app', async () => {
    const calls: Calls = [];
    const c = await connect(async (t, a) => { calls.push({ tool: t, args: a }); return { ok: true, data: {} }; });
    const bad: Array<[string, Record<string, unknown>]> = [
      ['idx_settings_get', {}], ['idx_settings_set', { key: 'x' }], ['idx_chat_send', { chatId: 'c1', text: 'x'.repeat(20_001) }],
      ['idx_chat_send', { chatId: 'c1', text: 'hi', extra: true }], ['idx_chat_create', { projectId: 'nope', cli: 'claude' }],
      ['idx_approval_answer', { chatId: 'c1', approvalId: 'p', decision: 'always' }], ['idx_chats_list', { limit: 0 }], ['idx_about', { unexpected: 1 }],
    ];
    for (const [name, args] of bad) {
      const r = await c.callTool({ name, arguments: args }).catch((e: unknown) => ({ isError: true, e }));
      expect((r as { isError?: boolean }).isError, `${name} ${JSON.stringify(args).slice(0, 60)}`).toBe(true);
    }
    expect(calls).toEqual([]);
  });

  it('many calls at once are each forwarded once and answered in their own order', async () => {
    const c = await connect(async (t, a) => {
      await new Promise((r) => setTimeout(r, Math.random() * 10));
      return { ok: true, data: { tool: t, n: (a as { chatId?: string }).chatId ?? null } };
    });
    const res = await Promise.all(Array.from({ length: 40 }, (_, i) => c.callTool({ name: 'idx_chat_status', arguments: { chatId: `c${i}` } })));
    expect(res.map((r) => (r.structuredContent as { n: string }).n)).toEqual(Array.from({ length: 40 }, (_, i) => `c${i}`));
  });
});

describe('ticket 831 CLI server (real loopback to an app stand-in)', () => {
  const dirs: string[] = [];
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const c of closers.splice(0)) await c(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('reads the lockfile for the port, connects with a scoped credential (never a full token), and reports a missing app or a wrong token plainly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-mcp-'));
    dirs.push(root);
    expect(() => readHost(root)).toThrow(CLI_BRIDGE.copy.notRunning);
    // IDX-1334: the full token is not in the lockfile; the server presents its chat's caller token, or the bridge-only token.
    const full = 'fullfullfullfullfull1234567890';
    const bridgeToken = 'bridgebridgebridge1234567890';
    const seen: Array<{ tool: string; args: unknown; caller?: string | undefined; role?: string | undefined }> = [];
    const server = await startRpcServer({ host: '127.0.0.1', port: 0, token: full, scoped: { chat: (id, t) => id === 'chat-9' && t === 'chat9token0123456789', bridgeToken: () => bridgeToken } });
    closers.push(() => server.close());
    server.handle('mcp.call', (p, c) => { seen.push({ tool: p.tool, args: p.args, caller: p.caller, role: c.role }); return { ok: true, data: { hi: 1 } }; });
    writeFileSync(join(root, 'host.json'), JSON.stringify({ pid: process.pid, port: server.port, bridgeToken, version: '7.7.7', protocol: PROTOCOL_VERSION, startedAt: 1 }));
    expect(readHost(root).version).toBe('7.7.7');
    expect(await hostCall(root)('idx_status', { a: 1 })).toEqual({ ok: true, data: { hi: 1 } });
    expect(await hostCall(root, 'chat-9', 'chat9token0123456789')('idx_about', {})).toEqual({ ok: true, data: { hi: 1 } });
    expect(seen).toEqual([{ tool: 'idx_status', args: { a: 1 }, caller: undefined, role: 'bridge' }, { tool: 'idx_about', args: {}, caller: 'chat-9', role: 'chat' }]);
    await expect(hostCall(root, 'chat-9', 'wrongwrongwrongwrong')('idx_about', {})).rejects.toThrow(CLI_BRIDGE.copy.notRunning);
    writeFileSync(join(root, 'host.json'), JSON.stringify({ pid: 1, port: server.port, bridgeToken: 'wrongwrongwrongwrong', version: '7', protocol: PROTOCOL_VERSION, startedAt: 1 }));
    await expect(hostCall(root)('idx_about', {})).rejects.toThrow(CLI_BRIDGE.copy.notRunning);
    // An older lockfile that still holds a full token: the server never uses it (it has no bridge token, so it is simply not let in).
    writeFileSync(join(root, 'host.json'), JSON.stringify({ pid: 1, port: server.port, token: full, version: '7', protocol: PROTOCOL_VERSION, startedAt: 1 }));
    await expect(hostCall(root)('idx_about', {})).rejects.toThrow(CLI_BRIDGE.copy.notRunning);
  });

  it('gives idx_chat_wait longer than the 30s RPC default', () => {
    expect(hostCallTimeoutMs('idx_chat_wait', { timeoutSec: 120 })).toBeGreaterThan(30_000);
    expect(hostCallTimeoutMs('idx_about', {})).toBeUndefined();
    // IDX-1477: the secret tools wait for the person's Allow (and a command), so they outlive the 30 s default.
    expect(hostCallTimeoutMs(TOOLBOX_COMPAT.secretTool, {})).toBeGreaterThan(TOOLBOX_COMPAT.secretWaitMs);
    expect(hostCallTimeoutMs(TOOLBOX_COMPAT.runSecretTool, {})).toBeGreaterThan(TOOLBOX_COMPAT.secretWaitMs + TOOLBOX_COMPAT.runSecret.timeoutMs);
  });

  it('IDX-1477: tb_secret takes only a name, tb_run_with_secret a command and names; other shapes are refused before the app is asked', async () => {
    const calls: Calls = [];
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createBridgeServer(async (tool, args) => { calls.push({ tool, args }); return { ok: true, data: { text: 'ok' } }; }, '1.2.3', [
      { name: TOOLBOX_COMPAT.secretTool, title: 't', description: 'd', readOnly: true, args: 'secret' },
      { name: TOOLBOX_COMPAT.runSecretTool, title: 't', description: 'd', readOnly: false, args: 'runSecret' },
    ], { control: false }).connect(b);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(a);
    const tools = (await c.listTools()).tools;
    expect(Object.keys(tools.find((t) => t.name === TOOLBOX_COMPAT.runSecretTool)!.inputSchema.properties ?? {}).sort()).toEqual(['command', 'names']);
    await c.callTool({ name: TOOLBOX_COMPAT.secretTool, arguments: { name: 'GITHUB' } });
    await c.callTool({ name: TOOLBOX_COMPAT.runSecretTool, arguments: { command: 'true', names: ['GITHUB'] } });
    const bad = await c.callTool({ name: TOOLBOX_COMPAT.runSecretTool, arguments: { command: 'true', names: [], extra: 1 } });
    expect(bad.isError).toBe(true);
    expect(calls.map((x) => x.tool)).toEqual([TOOLBOX_COMPAT.secretTool, TOOLBOX_COMPAT.runSecretTool]);
  });

  it('a socket that accepts and never speaks fails inside the connect budget', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-mcp-blackhole-'));
    dirs.push(root);
    const sockets: Socket[] = [];
    const server = createServer((s) => { sockets.push(s); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
    const port = (server.address() as AddressInfo).port;
    writeFileSync(join(root, 'host.json'), JSON.stringify({ pid: process.pid, port, bridgeToken: 'tokentokentokentoken1234567890', version: '7', protocol: PROTOCOL_VERSION, startedAt: 1 }));
    const winner = await Promise.race([
      hostCall(root, undefined, undefined, 80)('idx_about', {}).then(() => 'ok', (e: unknown) => e),
      new Promise<string>((resolve) => { setTimeout(() => resolve('hung'), 400); }),
    ]);
    expect(winner).toBeInstanceOf(Error);
    expect((winner as Error).message).toBe(CLI_BRIDGE.copy.notRunning);
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  });

  it('picks the data folder from the flag, then the env, then the default', () => {
    expect(dataRoot([CLI_BRIDGE.dataDirFlag, '/a'], { IDX_DATA_DIR: '/b' })).toBe('/a');
    expect(dataRoot([], { IDX_DATA_DIR: '/b' })).toBe('/b');
    expect(dataRoot([], {})).toMatch(/Application Support/);
  });
});
