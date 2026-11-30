import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { INTERRUPT, LIMIT_CARD } from '@idx/protocol/config';
import type { EventPayload, Message } from '@idx/protocol/schemas';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';

async function waitFor<T>(fn: () => T | undefined | Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > until) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const HOUR = 3_600_000;

/** IDX-897: the whole host on a fake clock. A limit hit is kept across a restart and the chat continues once after the reset. */
describe('continue at the limit reset over the host', () => {
  let host: RunningHost | undefined;
  let dir = '';
  const clients: RpcClient[] = [];
  afterEach(async () => { for (const c of clients.splice(0)) c.close?.(); await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });

  let clock = Date.UTC(2026, 10, 21, 1, 0, 0);
  const drivers = new Map<string, FakeDriver>();
  const boot = async () => {
    host = await startHost({
      dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, log: () => undefined, now: () => clock,
      drivers: { claude: (id) => { const d = new FakeDriver(id, { autoReply: true, now: () => clock }); drivers.set(id, d); return d; } },
    });
    return host;
  };
  const connect = async (h: RunningHost): Promise<RpcClient> => { const c = createRpcClient(new WebSocket(h.url)); clients.push(c); await c.ready; return c; };
  const close = async () => { clients.splice(0).forEach((c) => c.close?.()); await host?.close(); host = undefined; };
  const userTexts = async (c: RpcClient, id: string): Promise<string[]> => {
    const page = await c.call('session.messages', { id, limit: 100 });
    const list: Message[] = Array.isArray(page) ? page : (page as { messages: Message[] }).messages;
    return list.filter((m) => m.role === 'user').flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])));
  };

  it('stores the wait, re-arms after a restart, continues once after the reset (also after a second restart)', async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-limit-resume-')));
    let h = await boot();
    let a = await connect(h);
    const heard: EventPayload<'limitResume.changed'>[] = [];
    a.on('limitResume.changed', (p) => heard.push(p));
    const project = await a.call('project.createSandbox', { name: 'Limits' });
    const chat = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    await a.call('session.send', { id: chat.id, input: { text: 'build it' } });
    await waitFor(() => (drivers.get(chat.id)?.status === 'done' ? true : undefined));
    // Ask me first is the default and does not arm a wait. This test is the automatic wait.
    await a.call('settings.set', { limitContinueMode: 'auto' });
    // The CLI says the weekly limit was reached, with its reset time (what Claude's rate_limit_event becomes).
    const reset = clock + 5 * HOUR;
    drivers.get(chat.id)!.events.emit('message', {
      id: 'limit:1', sessionId: chat.id, role: 'system', ts: clock,
      parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error', resetsAt: reset }],
    });
    const armed = await waitFor(async () => { const l = await a.call('limitResume.list', {}); return l.length === 1 ? l : undefined; });
    expect(armed[0]).toMatchObject({ sessionId: chat.id, at: reset, state: 'waiting', source: 'auto', kind: 'claude' });
    await waitFor(() => (heard.length > 0 ? true : undefined));

    // Closed before the reset; still waiting after the next start.
    await close();
    clock += HOUR;
    h = await boot();
    a = await connect(h);
    expect((await a.call('limitResume.list', {}))[0]).toMatchObject({ sessionId: chat.id, state: 'waiting', at: reset });
    expect(await userTexts(a, chat.id)).toEqual(['build it']);

    // Closed across the reset: the next start sends Continue once.
    await close();
    clock = reset + LIMIT_CARD.resume.graceMs + 1000;
    h = await boot();
    a = await connect(h);
    await waitFor(async () => ((await userTexts(a, chat.id)).length === 2 ? true : undefined));
    expect(await userTexts(a, chat.id)).toEqual(['build it', INTERRUPT.continuePrompt]);
    expect((await a.call('limitResume.list', {}))[0]).toMatchObject({ state: 'sent', tries: 1 });

    // Another restart does not send it again.
    await close();
    clock += 60_000;
    h = await boot();
    a = await connect(h);
    await new Promise((r) => setTimeout(r, 300));
    expect(await userTexts(a, chat.id)).toEqual(['build it', INTERRUPT.continuePrompt]);

    // Cancel works over RPC.
    await a.call('limitResume.arm', { sessionId: chat.id, at: clock + HOUR });
    expect((await a.call('limitResume.list', {}))[0]).toMatchObject({ state: 'waiting', source: 'you' });
    await a.call('limitResume.clear', { sessionId: chat.id });
    expect(await a.call('limitResume.list', {})).toEqual([]);
  }, 30_000);

  // IDX-1348: the person's own choice under Ask me first (the default): the banner's "Continue by itself" after a rejection. The host must keep
  // exactly what was picked: armed means one waiting row that is sent once at the reset; Cancel means nothing is left and nothing is sent.
  it('Ask me first: a rejection arms nothing; Continue by itself schedules one continue, Cancel clears it, the last choice is what happens at the reset', async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-limit-ask-')));
    let h = await boot();
    let a = await connect(h);
    // Ticket 1383: automatic is the default now, so this test stores Ask me first (a stored choice stays).
    await a.call('settings.set', { limitContinueMode: 'ask' });
    const project = await a.call('project.createSandbox', { name: 'Limits' });
    const chat = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    const other = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    for (const c of [chat, other]) {
      await a.call('session.send', { id: c.id, input: { text: `build ${c.id === chat.id ? 'it' : 'that'}` } });
      await waitFor(() => (drivers.get(c.id)?.status === 'done' ? true : undefined));
    }
    const reset = clock + 5 * HOUR;
    for (const c of [chat, other]) {
      drivers.get(c.id)!.events.emit('message', {
        id: `limit:${c.id}`, sessionId: c.id, role: 'system', ts: clock,
        parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error', resetsAt: reset }],
      });
    }
    // The default policy says so in the chat and schedules nothing by itself.
    await waitFor(async () => {
      const page = await a.call('session.messages', { id: chat.id, limit: 100 });
      const list: Message[] = Array.isArray(page) ? page : (page as { messages: Message[] }).messages;
      return list.some((m) => m.role === 'system' && m.parts.some((p) => p.type === 'notice' && p.kind === 'info')) ? true : undefined;
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(await a.call('limitResume.list', {})).toEqual([]);

    // Pick, cancel, pick again on one chat; pick then cancel on the other.
    const row = await a.call('limitResume.arm', { sessionId: chat.id, at: reset });
    expect(row).toMatchObject({ sessionId: chat.id, at: reset, state: 'waiting', source: 'you' });
    expect(await a.call('limitResume.list', {})).toEqual([row]);
    await a.call('limitResume.clear', { sessionId: chat.id });
    expect(await a.call('limitResume.list', {})).toEqual([]);
    await a.call('limitResume.arm', { sessionId: chat.id, at: reset });
    await a.call('limitResume.arm', { sessionId: other.id, at: reset });
    await a.call('limitResume.clear', { sessionId: other.id });
    const kept = await a.call('limitResume.list', {});
    expect(kept.map((r) => [r.sessionId, r.state, r.source])).toEqual([[chat.id, 'waiting', 'you']]);

    // Across the reset (closed in between): only the chat still picked continues, once.
    await close();
    clock = reset + LIMIT_CARD.resume.graceMs + 1000;
    h = await boot();
    a = await connect(h);
    await waitFor(async () => ((await userTexts(a, chat.id)).length === 2 ? true : undefined));
    expect(await userTexts(a, chat.id)).toEqual(['build it', INTERRUPT.continuePrompt]);
    await new Promise((r) => setTimeout(r, 300));
    expect(await userTexts(a, other.id)).toEqual(['build that']);
  }, 30_000);
});
