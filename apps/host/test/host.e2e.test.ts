import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { EventPayload } from '@idx/protocol/schemas';
import { readFileSync } from 'node:fs';
import { CLAUDE_PAUSE_GRACE_MS, CLAUDE_TERMINAL_ONLY_COMMANDS, PRODUCT_NAME } from '@idx/protocol/config';
import { HOST_VERSION, HostAlreadyRunningError, claudeDriverConfig, readLock, startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

let dataDir: string;
const hosts: RunningHost[] = [];
const clients: RpcClient[] = [];

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-e2e-'))); });
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const h of hosts.splice(0)) await h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function boot(made: FakeDriver[], eagerResume = 0, extra: Parameters<typeof startHost>[0] = {}): Promise<RunningHost> {
  const host = await startHost({
    dataDir, eagerResume, log: () => undefined,
    drivers: { claude: (sessionId) => { const d = new FakeDriver(sessionId, { autoReply: true }); made.push(d); return d; } },
    ...extra,
  });
  hosts.push(host);
  return host;
}

async function connect(host: RunningHost): Promise<RpcClient> {
  const c = createRpcClient(new WebSocket(host.url));
  clients.push(c);
  await c.ready;
  return c;
}

// Starts a real host and restarts it; 5 s is too tight on a busy Mac.
describe('host end-to-end', { timeout: 30_000 }, () => {
  it('publishes a 0600 lockfile and removes it on close', async () => {
    const host = await boot([]);
    const lock = readLock(host.paths.lockfile);
    expect(lock).toMatchObject({ pid: process.pid, port: host.port, protocol: 1 });
    // IDX-1334: the full token is never on disk for a host the desktop starts; only the bridge-only token is.
    expect(lock?.token).toBe(lock?.bridgeToken); // the bridge-only token, for an older build to see the host alive
    expect(readFileSync(host.paths.lockfile, 'utf8')).not.toContain(host.token);
    expect(lock?.bridgeToken).toMatch(/^[a-f0-9]{64}$/);
    expect(statSync(host.paths.lockfile).mode & 0o777).toBe(0o600);
    await host.close();
    expect(existsSync(host.paths.lockfile)).toBe(false);
  });

  it('rejects clients with the wrong token', async () => {
    const host = await boot([]);
    const bad = createRpcClient(new WebSocket(`ws://127.0.0.1:${host.port}/?token=wrong-token-000000000`));
    await expect(bad.ready).rejects.toMatchObject({ code: RpcErrorCode.Closed });
  });

  it('round-trips a chat turn and raises attention for every window', async () => {
    const host = await boot([]);
    const a = await connect(host);
    const b = await connect(host);
    const statuses: string[] = [];
    const attention: EventPayload<'attention.changed'>[] = [];
    a.on('session.event', (p) => { if (p.event.type === 'status') statuses.push(p.event.status); });
    b.on('attention.changed', (p) => attention.push(p));

    expect((await a.call('host.ping', {})).pong).toBe(true);
    const project = await a.call('project.createSandbox', { name: 'E2E Demo' });
    expect(project.kind).toBe('sandbox');
    expect(project.path.startsWith(host.paths.sandboxes)).toBe(true);
    const session = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    await a.call('session.send', { id: session.id, input: { text: 'ready?' } });

    // IDX-101: a reply ending in "?" finishes the turn (done), it does not wait on the user.
    await waitFor(() => (statuses.includes('done') ? true : undefined));
    expect(statuses).toEqual(['working', 'done']);
    const items = await waitFor(() => attention.at(-1)?.items);
    expect(items).toEqual([expect.objectContaining({ sessionId: session.id, kind: 'done' })]);
    const history = await b.call('session.messages', { id: session.id });
    expect(history.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('eagerly resumes recent sessions after a restart', async () => {
    const first: FakeDriver[] = [];
    const host1 = await boot(first);
    const c = await connect(host1);
    const project = await c.call('project.createSandbox', {});
    const session = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    const fresh = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    await c.call('session.send', { id: session.id, input: { text: 'remember me' } });
    c.close();
    await host1.close();

    const second: FakeDriver[] = [];
    const host2 = await boot(second, 8);
    await host2.eagerResume;
    expect(second).toHaveLength(2);
    const prompted = second.find((d) => d.sessionId === session.id);
    expect(prompted?.resumedFrom).toEqual({ providerSessionId: `fake-${session.id}`, fork: false });
    // Never prompted → no transcript yet → started fresh, not resumed.
    const unprompted = second.find((d) => d.sessionId === fresh.id);
    expect(unprompted?.calls.map((x) => x.method)).toEqual(['start']);
  });

  it('reports the host package version over RPC and in the lockfile', async () => {
    const host = await boot([]);
    const c = await connect(host);
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(HOST_VERSION).toBe(pkg.version);
    expect(await c.call('host.version', {})).toEqual({ version: HOST_VERSION, protocol: 1 });
    expect(readLock(host.paths.lockfile)?.version).toBe(HOST_VERSION);
  });

  it('builds the Claude driver config the adapter receives (no defaults baked into the adapter)', () => {
    const cfg = claudeDriverConfig({ home: '/Users/me', env: {} });
    expect(cfg).toEqual({
      claudeExecutable: '/Users/me/.local/bin/claude',
      terminalOnlyCommands: CLAUDE_TERMINAL_ONLY_COMMANDS,
      pauseGraceMs: CLAUDE_PAUSE_GRACE_MS,
      clientApp: `idx/${HOST_VERSION}`,
    });
    expect(claudeDriverConfig({ home: '/h', env: { IDX_CLAUDE_PATH: '/opt/c' } }).claudeExecutable).toBe('/opt/c');
    expect(PRODUCT_NAME).toBe('IDX');
  });

  it('lets other subsystems register handlers', async () => {
    const host = await boot([], 0, { register: (ctx) => ctx.server.handle('files.reveal', () => ({ ok: true as const })) });
    const c = await connect(host);
    expect(await c.call('files.reveal', { path: '/nowhere', app: 'finder' })).toEqual({ ok: true });
  });

  it('refuses a second host on the same data dir in the same process, without touching the first', async () => {
    const first = await boot([]);
    const before = readFileSync(first.paths.lockfile, 'utf8');
    await expect(startHost({ dataDir, eagerResume: 0, log: () => undefined })).rejects.toBeInstanceOf(HostAlreadyRunningError);
    expect(readFileSync(first.paths.lockfile, 'utf8')).toBe(before);
    const c = await connect(first);
    expect((await c.call('host.ping', {})).pong).toBe(true);
    await first.close();
    expect(existsSync(first.paths.lockfile)).toBe(false);
    const again = await boot([]);
    expect(readLock(again.paths.lockfile)?.port).toBe(again.port);
    expect(readFileSync(again.paths.lockfile, 'utf8')).not.toContain(again.token);
  });
});


describe('IDX-9 quick chats over the wire', () => {
  it('quick-starts a chat, titles it from the first prompt, and archives idle sandboxes on the next start', async () => {
    let t = Date.UTC(2026, 9, 1);
    const made: FakeDriver[] = [];
    let host = await boot(made, 0, { now: () => t });
    let c = await connect(host);
    const changed: Array<EventPayload<'project.changed'>> = [];
    c.on('project.changed', (p) => { changed.push(p); });
    const { project, session } = await c.call('session.quickStart', {});
    expect(project).toMatchObject({ kind: 'sandbox', name: expect.stringMatching(/^chat-/) });
    await c.call('session.send', { id: session.id, input: { text: 'Plan the launch email' } });
    await waitFor(() => changed.find((e) => e.project.name === 'Plan the launch email'));
    expect(await c.call('settings.set', { sandboxCleanupDays: 7 })).toEqual({ sandboxCleanupDays: 7, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: true, agentProgressSummaries: true });
    c.close();
    await host.close();
    hosts.splice(0);

    t += 8 * 24 * 60 * 60 * 1000;
    host = await boot(made, 0, { now: () => t });
    c = await connect(host);
    expect((await c.call('project.list', {})).map((p) => p.id)).not.toContain(project.id);
    expect((await c.call('project.list', { includeArchived: true })).find((p) => p.id === project.id)).toMatchObject({ archived: true });
    expect(existsSync(project.path)).toBe(true);
  });

  it('keeps the data folder 0700 and idx.db 0600, also when an older build left them open', async () => {
    chmodSync(dataDir, 0o755);
    const host = await boot([]);
    const mode = (f: string): number => statSync(f).mode & 0o777;
    expect(mode(dataDir)).toBe(0o700);
    expect(mode(host.paths.logs)).toBe(0o700);
    expect(mode(host.paths.db)).toBe(0o600);
  });

  it('names models before any session exists: session.models waits for the CLI probe on a cold start (11 Oct item)', async () => {
    let calls = 0;
    const listed = [{ value: 'default', displayName: 'Default', description: 'd', supportsAutoMode: false }, { value: 'syn-a', displayName: 'Syn A', description: 'a', supportsAutoMode: false }];
    const host = await boot([], 0, { modelProbe: () => async () => { calls += 1; return listed; } });
    const c = await connect(host);
    const models = await c.call('session.models', {});
    expect(models.map((m) => m.value)).toEqual(['default', 'syn-a']);
    expect(models[0]).toMatchObject({ isDefault: true });
    expect(calls).toBe(1); // the startup probe and the first call share one probe
    expect(existsSync(join(dataDir, 'model-cache.json'))).toBe(true);
    await c.call('session.models', {});
    expect(calls).toBe(1); // a fresh cache is not probed again
  });

  it('a failing probe leaves the picker on its fallback and never breaks startup', async () => {
    const host = await boot([], 0, { modelProbe: () => async () => { throw new Error('no claude'); } });
    const c = await connect(host);
    expect(await c.call('session.models', {})).toEqual([]);
  });

  it('per-turn diffs end to end: a turn that edits a file gets "Open diff" and session.diff returns its hunk (11 Oct item)', async () => {
    const host = await boot([]);
    const c = await connect(host);
    const project = await c.call('project.createSandbox', {});
    writeFileSync(join(project.path, 'notes.txt'), 'one\n');
    const session = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    await c.call('session.send', { id: session.id, input: { text: 'edit notes.txt' } });
    let summaryId = '';
    for (let i = 0; i < 200 && summaryId === ''; i++) {
      const { messages } = await c.call('session.messages', { id: session.id });
      summaryId = messages.find((m) => m.parts.some((p) => p.type === 'files_changed' && p.diff === true))?.id ?? '';
      if (summaryId === '') await new Promise((r) => setTimeout(r, 10));
    }
    expect(summaryId).not.toBe('');
    const diffs = await c.call('session.diff', { sessionId: session.id, messageId: summaryId });
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({ add: 1, del: 0 });
    expect(diffs[0]!.patch).toMatch(/^\+fake edit/m);
  });

  it('a probe that throws synchronously, or a cache write that fails, never breaks startup or session.models', async () => {
    const host = await boot([], 0, { modelProbe: () => () => { throw new Error('sync nope'); } });
    const c = await connect(host);
    expect(await c.call('session.models', {})).toEqual([]);
    await host.close(); hosts.splice(hosts.indexOf(host), 1);
    mkdirSync(join(dataDir, 'model-cache.json.tmp'));
    const host2 = await boot([], 0, { modelProbe: () => async () => [{ value: 'syn-a', displayName: 'Syn A', description: 'a', supportsAutoMode: false }] });
    const c2 = await connect(host2);
    expect(await c2.call('session.models', {})).toEqual([]);
  });
});
