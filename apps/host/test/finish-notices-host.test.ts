import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { FINISH_NOTICE } from '@idx/protocol/config';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

/** IDX-1883: the real host, a fake agent. `chat.finished` is the one source for the Mac and the phone. */
describe('one finished notice per message the person sent (host wiring)', () => {
  let dataDir: string;
  let host: RunningHost | null = null;
  let desk: RpcClient;
  let notices: Array<{ sessionId: string; body: string }> = [];
  const fakes = new Map<string, FakeDriver>();
  const SETTLE = 100;
  /** Longer than the settle time and two looks. */
  const quiet = (): Promise<void> => new Promise((r) => { setTimeout(r, SETTLE + 2 * FINISH_NOTICE.tickMs + 200); });

  async function boot(): Promise<void> {
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined,
      drivers: { claude: (sessionId) => { const d = new FakeDriver(sessionId, { autoReply: true, holdPrefix: '!hold' }); fakes.set(sessionId, d); return d; } },
    });
    desk = createRpcClient(new WebSocket(host.url));
    await desk.ready;
    desk.on('chat.finished', (raw) => { notices.push(raw as { sessionId: string; body: string }); });
  }
  beforeEach(async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-finish-')));
    process.env[FINISH_NOTICE.envSettleMs] = String(SETTLE);
    notices = [];
    await boot();
  });
  afterEach(async () => {
    delete process.env[FINISH_NOTICE.envSettleMs];
    desk.close();
    await host?.close();
    host = null;
    fakes.clear();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const chat = async (): Promise<string> => {
    const project = await desk.call('project.createSandbox', { name: 'Alpha', asProject: true });
    return (await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'Fix login' })).id;
  };
  /** A turn the chat starts by itself: nothing was sent. */
  const selfTurn = (id: string, text: string): void => {
    const d = fakes.get(id)!;
    d.events.emit('status', { status: 'working' });
    d.events.emit('message', { id: `self-${text}-${Math.random()}`, sessionId: id, role: 'assistant', ts: Date.now(), parts: [{ type: 'text', text }] });
    d.events.emit('status', { status: 'done', attention: 'done' });
  };
  const job = (id: string, status: 'running' | 'completed'): void => {
    fakes.get(id)!.events.emit('message', { id: `job-${id}`, sessionId: id, role: 'system', ts: Date.now(), parts: [{ type: 'task', taskId: 't1', taskType: 'local_bash', description: 'encode the film', status, background: true, startedAt: Date.now() }] });
  };

  it('one message is one notice with the reply\'s first sentence; 14 turns the chat starts by itself add none', async () => {
    const id = await chat();
    await desk.call('session.send', { id, input: { text: 'fix it' } });
    await waitFor(() => notices[0], 5000);
    expect(notices[0]).toMatchObject({ sessionId: id, body: 'echo: fix it.' });
    for (let i = 0; i < 14; i++) selfTurn(id, `woke ${i}`);
    await quiet();
    expect(notices).toHaveLength(1);
  });

  it('one message, five turns while a job runs: one notice, after the job and the last turn', async () => {
    const id = await chat();
    await desk.call('session.send', { id, input: { text: '!hold start the encode' } });
    await waitFor(() => (fakes.get(id)!.status === 'working' ? true : undefined));
    job(id, 'running');
    fakes.get(id)!.events.emit('status', { status: 'done', attention: 'done' });
    for (let i = 0; i < 4; i++) selfTurn(id, `progress ${i}`);
    await quiet();
    expect(notices).toEqual([]);
    selfTurn(id, 'The film is encoded. It is in out.mp4.');
    job(id, 'completed');
    await waitFor(() => notices[0], 5000);
    await quiet();
    expect(notices.map((n) => n.body)).toEqual(['The film is encoded.']);
  }, 20_000);

  it('a restart starts no burst', async () => {
    const id = await chat();
    await desk.call('session.send', { id, input: { text: 'fix it' } });
    desk.close();
    await host!.close();
    notices = [];
    await boot();
    await quiet();
    expect(notices).toEqual([]);
  }, 20_000);
});
