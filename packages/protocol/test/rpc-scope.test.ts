import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { HOST_RPC_SCOPE } from '../src/config.js';
import { RpcErrorCode } from '../src/rpc/wire.js';
import { roleMayCall, startRpcServer, type RpcClientInfo, type RpcServer } from '../src/rpc/server.js';
import { methods, type MethodName } from '../src/schemas/methods.js';

/**
 * IDX-1334: the full token reaches every method; a scoped credential (an agent's chat token, or the bridge-only token) reaches only
 * HOST_RPC_SCOPE.scopedMethods, only for its own chat, and gets no events. Every method in the catalogue is checked, so a method added later
 * is refused to a scoped caller by default.
 */
const FULL = 'full-token-0123456789abcdef';
const BRIDGE = 'bridge-token-0123456789abcdef';
const CHAT = 'chat-aaaa';
const CHAT_TOKEN = 'chat-token-0123456789abcdef';
let server: RpcServer | undefined;
afterEach(async () => { await server?.close(); server = undefined; });

async function client(url: string) {
  const ws = new WebSocket(url);
  const got: Array<Record<string, unknown>> = [];
  const waiters = new Map<number, (v: Record<string, unknown>) => void>();
  ws.on('message', (d) => {
    const v = JSON.parse(String(d)) as Record<string, unknown>;
    if (typeof v.id === 'number' && waiters.has(v.id)) { waiters.get(v.id)!(v); waiters.delete(v.id); } else got.push(v);
  });
  await new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject); });
  let n = 0;
  const call = (method: string, params: unknown = {}): Promise<Record<string, unknown>> => new Promise((r) => {
    const id = ++n;
    waiters.set(id, r);
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
  return { ws, call, events: got };
}

async function rig() {
  server = await startRpcServer({
    host: '127.0.0.1', port: 0, token: FULL,
    scoped: { chat: (id, t) => id === CHAT && t === CHAT_TOKEN, bridgeToken: () => BRIDGE },
  });
  const seen: Array<{ method: string; params: unknown; client: RpcClientInfo }> = [];
  // A handler for EVERY method the protocol knows: dispatch can only reach a method that has a spec, so this is every method a host can register.
  for (const m of Object.keys(methods) as MethodName[]) {
    server.handle(m, ((params: unknown, c: RpcClientInfo) => { seen.push({ method: m, params, client: c }); throw new Error('handler ran'); }) as never);
  }
  const base = `ws://127.0.0.1:${server.port}/`;
  return {
    seen,
    full: () => client(`${base}?token=${FULL}`),
    chat: (id = CHAT, t = CHAT_TOKEN) => client(`${base}?token=${t}&${HOST_RPC_SCOPE.chatParam}=${id}`),
    bridge: () => client(`${base}?token=${BRIDGE}`),
  };
}

describe('IDX-1334 scoped host credentials', () => {
  it('the allowlist is exactly the agent tool methods, and each of them exists', () => {
    expect([...HOST_RPC_SCOPE.scopedMethods].sort()).toEqual(['mcp.call', 'toolbox.bridge']);
    for (const m of HOST_RPC_SCOPE.scopedMethods) expect(Object.keys(methods)).toContain(m);
    expect(roleMayCall('full', 'session.answerPermission')).toBe(true);
    expect(roleMayCall('chat', 'session.answerPermission')).toBe(false);
  });

  it('a scoped caller is refused on EVERY registered method except the allowlist (default deny); the full token reaches all', async () => {
    const r = await rig();
    const all = Object.keys(methods);
    expect(server!.registered().sort()).toEqual([...all].sort());
    for (const make of [r.chat, r.bridge]) {
      const c = await make();
      for (const m of server!.registered()) {
        const out = await c.call(m, {});
        const err = out.error as { code: number } | undefined;
        if (HOST_RPC_SCOPE.scopedMethods.includes(m)) expect(err?.code, m).not.toBe(RpcErrorCode.Forbidden);
        else expect(err?.code, m).toBe(RpcErrorCode.Forbidden);
      }
      // A method that does not exist is refused the same way (it learns nothing about what exists).
      expect(((await c.call('no.such.method', {})).error as { code: number }).code).toBe(RpcErrorCode.Forbidden);
      c.ws.close();
    }
    expect(r.seen.every((s) => HOST_RPC_SCOPE.scopedMethods.includes(s.method))).toBe(true);
    const f = await r.full();
    for (const m of ['session.answerPermission', 'session.setMode', 'toolbox.trust', 'settings.set']) {
      expect(((await f.call(m, {})).error as { code: number }).code, m).not.toBe(RpcErrorCode.Forbidden);
    }
    f.ws.close();
  });

  it('answerPermission, setMode and toolbox trust are refused to a chat token; the bridge call runs for its own chat only', async () => {
    const r = await rig();
    server!.handle('mcp.call', (p, c) => ({ ok: true, data: { caller: p.caller ?? null, role: c.role ?? null, chat: c.chatId ?? null, token: p.callerToken !== undefined } }));
    const c = await r.chat();
    for (const [m, p] of [
      ['session.answerPermission', { id: CHAT, permissionId: 'p1', decision: 'allow' }],
      ['session.setMode', { id: CHAT, mode: 'bypass' }],
      ['toolbox.trust', { id: 'srv' }],
      ['toolbox.trustImported', {}],
      ['toolbox.add', {}],
    ] as const) expect(((await c.call(m, p)).error as { code: number }).code, m).toBe(RpcErrorCode.Forbidden);
    expect((await c.call('mcp.call', { tool: 'idx_about', args: {}, caller: CHAT, callerToken: CHAT_TOKEN })).result)
      .toEqual({ ok: true, data: { caller: CHAT, role: 'chat', chat: CHAT, token: true } });
    // No caller given: it still acts as its own chat, never as nobody or another.
    expect(((await c.call('mcp.call', { tool: 'idx_about', args: {} })).result as { data: { caller: string } }).data.caller).toBe(CHAT);
    // Another chat's id is refused.
    expect(((await c.call('mcp.call', { tool: 'idx_about', args: {}, caller: 'chat-other', callerToken: CHAT_TOKEN })).error as { code: number }).code).toBe(RpcErrorCode.Forbidden);
    c.ws.close();
    // The bridge-only token never acts for a chat: a claimed id loses its token (the bridge uses a bare claim only to refuse more).
    const b = await r.bridge();
    expect(((await b.call('mcp.call', { tool: 'idx_about', args: {}, caller: CHAT, callerToken: CHAT_TOKEN })).result as { data: unknown }).data)
      .toEqual({ caller: CHAT, role: 'bridge', chat: null, token: false });
    b.ws.close();
  });

  it('a wrong chat token, a chat token for another chat, or no chat id is not let in', async () => {
    const r = await rig();
    await expect(r.chat(CHAT, 'wrong-token-0123456789')).rejects.toThrow(/401/);
    await expect(r.chat('chat-other', CHAT_TOKEN)).rejects.toThrow(/401/);
    await expect(client(`ws://127.0.0.1:${server!.port}/?token=${CHAT_TOKEN}`)).rejects.toThrow(/401/);
  });

  it('a scoped connection gets no events (they carry every chat and its approvals); a full one does', async () => {
    const r = await rig();
    const c = await r.chat();
    const f = await r.full();
    server!.broadcast('terminal.data', { terminalId: 't1', offset: 0, data: 'secret text from another chat' });
    await new Promise((res) => setTimeout(res, 150));
    expect(c.events).toEqual([]);
    expect(f.events.map((e) => e.method)).toEqual(['terminal.data']);
    c.ws.close(); f.ws.close();
  });
});
