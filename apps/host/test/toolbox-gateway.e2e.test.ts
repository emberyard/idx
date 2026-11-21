import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

const fixture = fileURLToPath(new URL('../src/toolbox/fixture-server.mjs', import.meta.url));
const bin = fileURLToPath(new URL('../../../packages/mcp/src/bin.ts', import.meta.url));
const tsx = createRequire(import.meta.url).resolve('tsx');
let dataDir: string;
let host: RunningHost | null = null;
let app: RpcClient | null = null;
const drivers = new Map<string, FakeDriver>();

afterEach(async () => {
  app?.close(); app = null;
  await host?.close(); host = null;
  rmSync(dataDir, { recursive: true, force: true });
});

function speak(env: Record<string, string>, messages: unknown[]): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--conditions=@idx/source', '--import', tsx, bin, '--data-dir', dataDir], {
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const got: unknown[] = [];
    let buf = '';
    let stderr = '';
    const need = messages.filter((m) => typeof (m as { id?: unknown }).id === 'number').length;
    const timer = setTimeout(() => { child.kill(); reject(new Error(`tool server timed out after ${got.length} messages. ${stderr.slice(0, 400)}`)); }, 20_000);
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-800); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        if (line.trim() !== '') got.push(JSON.parse(line));
        nl = buf.indexOf('\n');
        if (got.length >= need) { clearTimeout(timer); child.kill(); resolve(got); return; }
      }
    });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  });
}

describe('toolbox gateway on an isolated host', () => {
  it('Claude, Grok and Cursor each receive the one server and the one skill', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-tb-e2e-')));
    const factory = (id: string) => { const d = new FakeDriver(id, { autoReply: true }); drivers.set(id, d); return d; };
    host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, drivers: { claude: factory, grok: factory, cursor: factory } });
    app = createRpcClient(new WebSocket(host.url));
    await app.ready;
    const added = await app.call('toolbox.add', { kind: 'server', name: 'ping', about: 'Answers pong', scope: 'user', command: process.execPath, args: [fixture] });
    await app.call('toolbox.trust', { id: added.servers[0]!.id });
    await app.call('toolbox.add', { kind: 'skill', name: 'Hello', about: 'A greeting', scope: 'user', body: 'Say hello from the toolbox.' });
    const project = await app.call('project.createSandbox', { name: 'Toolbox proof' });
    const kinds = ['claude', 'grok', 'cursor'] as const;
    for (const kind of kinds) {
      const session = await app.call('session.create', { projectId: project.id, kind, title: kind });
      await app.call('session.send', { id: session.id, input: { text: 'hi' } });
      const started = drivers.get(session.id)?.started;
      expect(started?.idxServer?.name, kind).toBeTruthy();
      const token = started!.idxServer!.env.IDX_CHAT_TOKEN ?? started!.profileEnv?.IDX_CHAT_TOKEN;
      const caller = started!.idxServer!.env.IDX_CHAT_ID ?? session.id;
      expect(token, kind).toBeTruthy();
      const bridge = await app.call('toolbox.bridge', { caller, callerToken: token });
      const names = bridge.tools.map((t) => t.name);
      expect(names, kind).toContain(TOOLBOX.skillsList);
      expect(names, kind).toContain(TOOLBOX.skillLoad);
      expect(names, kind).toContain('tb_ping__ping');
      const ping = await app.call('mcp.call', { tool: 'tb_ping__ping', args: {}, caller, callerToken: token });
      expect(ping, kind).toMatchObject({ ok: true, data: { text: 'pong' } });
      const skill = await app.call('mcp.call', { tool: TOOLBOX.skillLoad, args: { name: 'Hello' }, caller, callerToken: token });
      expect(skill, kind).toMatchObject({ ok: true, data: { text: expect.stringContaining('Say hello from the toolbox.') } });
      if (kind === 'claude') {
        const listed = await speak(started!.idxServer!.env, [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proof', version: '0' } } },
          { jsonrpc: '2.0', method: 'notifications/initialized' },
          { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
          { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tb_ping__ping', arguments: {} } },
        ]);
        const tools = listed.find((m) => (m as { id?: number }).id === 2) as { result?: { tools?: Array<{ name: string }> } };
        expect(tools.result?.tools?.map((t) => t.name)).toEqual(expect.arrayContaining(['tb_ping__ping', TOOLBOX.skillLoad]));
        const called = listed.find((m) => (m as { id?: number }).id === 3) as { result?: { content?: Array<{ text?: string }> } };
        expect(called.result?.content?.[0]?.text).toContain('pong');
      }
    }
  }, 60_000);
});
