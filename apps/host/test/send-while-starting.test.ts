import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { ResumeOptions, SendInput, StartOptions } from '@idx/protocol/driver';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-1601: after the host restarts a chat (or while a chat starts) the driver is registered before it is ready. A message sent in that
 * window reached the driver and failed with "Cannot send: the chat is new" ("Not sent" in the window). The real Claude driver refuses a
 * send until its start or resume finished; this one does the same, slowly, so the window is wide enough to hit.
 */
class SlowDriver extends FakeDriver {
  ready = false;
  override async start(opts: StartOptions): Promise<void> { await new Promise((r) => setTimeout(r, 400)); await super.start(opts); this.ready = true; }
  override async resume(opts: ResumeOptions): Promise<void> { await new Promise((r) => setTimeout(r, 400)); await super.resume(opts); this.ready = true; }
  override async send(input: SendInput): Promise<{ messageId: string }> {
    if (!this.ready) throw new Error('Cannot send: the chat is new');
    return super.send(input);
  }
}

let dataDir: string;
let host: RunningHost | null = null;
let client: RpcClient | null = null;
afterEach(async () => { client?.close(); client = null; await host?.close(); host = null; rmSync(dataDir, { recursive: true, force: true }); });

describe('a message sent while the chat is still starting', () => {
  it('after a host restart, a second message sent while the chat is resuming waits for it and is sent', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-send-race-')));
    const factory = (id: string) => new SlowDriver(id, { autoReply: true });
    host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, drivers: { claude: factory }, loopWatch: false });
    client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    const project = await client.call('project.createSandbox', { name: 'Race' });
    const chat = await client.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', title: 'Race chat' });
    await client.call('session.send', { id: chat.id, input: { text: 'before the restart' } });
    // The host restarts: the chat has no process until something needs it.
    client.close(); await host.close();
    host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, drivers: { claude: factory }, loopWatch: false });
    client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    const first = client.call('session.send', { id: chat.id, input: { text: 'one' } });
    await new Promise((r) => setTimeout(r, 150)); // the driver exists now, its resume is still running
    const second = client.call('session.send', { id: chat.id, input: { text: 'two' } });
    const [a, b] = await Promise.all([first, second]);
    expect(a.messageId).toBeTruthy();
    expect(b.messageId).toBeTruthy();
  });
});
