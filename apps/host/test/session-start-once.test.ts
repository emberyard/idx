import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const startsOf = (): number => env.made.reduce((n, d) => n + d.calls.filter((c) => c.method === 'start' || c.method === 'resume').length, 0);

describe('IDX-713: a failed start is attempted once', () => {
  it('the first send after a failed create shows that failure and does not start the CLI again', async () => {
    let broken = true;
    env = makeSessionEnv({ configure: (d) => { if (broken) d.failStart = new Error('cli hung'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(s).toMatchObject({ status: 'error', lastError: 'Start failed: cli hung' });
    expect(startsOf()).toBe(1);
    await expect(env.sessions.send(s.id, { text: 'hello' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: 'Start failed: cli hung' });
    expect(startsOf()).toBe(1); // no second CLI start
    // Retry always starts again, and works once the fault is gone.
    broken = false;
    const retried = await env.sessions.resume(s.id);
    expect(startsOf()).toBe(2);
    expect(retried.status).toBe('idle');
    await expect(env.sessions.send(s.id, { text: 'hello' })).resolves.toMatchObject({ messageId: expect.any(String) });
  });

  it('only the first send reuses the failure: the next send tries again', async () => {
    env = makeSessionEnv({ configure: (d) => { d.failStart = new Error('nope'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(env.sessions.send(s.id, { text: 'a' })).rejects.toThrow('Start failed: nope');
    expect(startsOf()).toBe(1);
    await expect(env.sessions.send(s.id, { text: 'b' })).rejects.toThrow();
    expect(startsOf()).toBe(2);
  });

  it('Retry while the create start is still running joins it (one CLI start), and a send after it shows the same failure', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    env = makeSessionEnv({
      configure: (d) => { d.start = async (o) => { d.calls.push({ method: 'start', args: [o] }); await gate; throw new Error('late failure'); }; },
    });
    const creating = env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setTimeout(r, 20));
    const sessionId = env.sessions.list()[0]!.id;
    const retry = env.sessions.resume(sessionId);
    await new Promise((r) => setTimeout(r, 20));
    expect(startsOf()).toBe(1); // Retry joined the running start
    release();
    const [created, retried] = await Promise.all([creating, retry]);
    expect(created.status).toBe('error');
    expect(retried.lastError).toBe('Start failed: late failure');
    expect(startsOf()).toBe(1);
  });
});

describe('IDX-713: Retry always starts a fresh attempt', () => {
  it('Retry clicked while the chat shows its failure and an attempt is running ends that attempt and starts again', async () => {
    let failing = true;
    const gates: Array<() => void> = [];
    env = makeSessionEnv({
      configure: (d) => {
        d.start = async (o) => {
          d.calls.push({ method: 'start', args: [o] });
          if (!failing) return;
          await new Promise<void>((resolve) => { gates.push(resolve); });
          throw new Error('hung');
        };
        d.stop = async () => { gates.splice(0).forEach((g) => g()); };
      },
    });
    const creating = env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setTimeout(r, 20));
    gates.splice(0).forEach((g) => g()); // first attempt fails
    const s = await creating;
    expect(s.status).toBe('error');
    expect(startsOf()).toBe(1);
    // Retry #1 (fault still on): an attempt is running and the chat still shows the failure.
    const retry1 = env.sessions.resume(s.id, { restart: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(startsOf()).toBe(2);
    // The person fixes it and clicks Retry again while attempt 2 is still running: it is not swallowed.
    failing = false;
    const retry2 = env.sessions.resume(s.id, { restart: true });
    const [, final] = await Promise.all([retry1.catch(() => undefined), retry2]);
    expect(startsOf()).toBe(3);
    expect(final.status).toBe('idle');
    expect(env.sessions.isLive(s.id)).toBe(true);
  });
});

describe('ticket 1925: a chat asked for again under the same message id is the same chat', () => {
  const clientId = '0b5c6f3e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';
  it('two asks while it starts, and one after, give one chat; once the message reaches it the id is let go', async () => {
    env = makeSessionEnv({});
    const ask = () => env.sessions.create({ projectId: env.projectId, kind: 'claude', clientId });
    const [a, b] = await Promise.all([ask(), ask()]);
    expect((await ask()).id).toBe(a.id);
    expect(b.id).toBe(a.id);
    expect(env.sessions.list()).toHaveLength(1);
    await env.sessions.send(a.id, { text: 'hello', clientId });
    expect((await ask()).id).not.toBe(a.id);
  });
});

describe('ticket 1925: a retried first message never runs outside the copy it asked for', () => {
  it('after the engine stopped mid-copy, the retry makes the copy before the CLI starts', async () => {
    let copies = 0;
    let started = -1;
    env = makeSessionEnv({
      deps: { prepareCopy: async () => { copies += 1; if (copies === 1) await new Promise(() => undefined); } },
      configure: (d) => { d.start = async (o) => { started = copies; d.calls.push({ method: 'start', args: [o] }); }; },
    });
    const clientId = '1b5c6f3e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';
    const ask = () => env.sessions.create({ projectId: env.projectId, kind: 'claude', clientId, ownCopy: true });
    void ask();
    await new Promise((r) => setTimeout(r, 20));
    // The restart: only what was stored is left.
    const memory = env.sessions as unknown as { makingFor: Map<string, unknown>; copyMaking: Map<string, unknown> };
    memory.makingFor.clear();
    memory.copyMaking.clear();
    const again = await ask();
    await env.sessions.send(again.id, { text: 'hello', clientId });
    expect(copies).toBe(2);
    expect(started).toBe(2);
  });
});
