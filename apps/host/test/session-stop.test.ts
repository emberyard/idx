import { SENDING, WORKING_WATCHDOG } from '@idx/protocol/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSessionEnv, type SessionEnv, pausedMessages } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { vi.useRealTimers(); await env.sessions.stopAll(); env.cleanup(); });

const stoppedRows = (id: string) => env.sessions.messages(id).messages.filter((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped'));

describe('IDX-221: a turn the user stopped says so, once', () => {
  for (const kind of ['claude', 'gemini'] as const) {
    it(`${kind}: Stop while working adds one "Stopped by you" row after the turn ends; the partial turn stays`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold build it' });
      expect(env.sessions.get(s.id).status).toBe('working');
      await env.sessions.interrupt(s.id);
      expect(env.sessions.get(s.id).status).toBe('idle');
      const rows = stoppedRows(s.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ role: 'system', parts: [{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }] });
      const all = env.sessions.messages(s.id).messages;
      // Nothing is thrown away: the prompt, the tool call and its (interrupted) result are still there, before the row.
      expect(all.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'system']);
    });
  }
  it('a redirect (Stop + new message) and a turn that ended by itself add no row; a stale request does not mark the next turn', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.interrupt(s.id, true);
    expect(stoppedRows(s.id)).toHaveLength(0);
    // Stop while idle: nothing to stop, nothing remembered.
    await env.sessions.interrupt(s.id);
    await env.sessions.send(s.id, { text: '!hold two' });
    env.lastDriver().events.emit('status', { status: 'done', attention: 'done' });
    expect(stoppedRows(s.id)).toHaveLength(0);
  });
  it('IDX-948: queued messages do not run after a stop; they go back to the message box', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'then this' });
    await env.sessions.interrupt(s.id);
    const users = env.sessions.messages(s.id).messages.filter((m) => m.role === 'user' && !m.queued);
    expect(users).toHaveLength(1);
    expect(pausedMessages(env.sessions, s.id)[0]!.messages.map((m) => m.text)).toEqual(['then this']);
  });
});

describe('IDX-946: a Stop that Claude never answers', () => {
  it('cannot leave the chat Working: after the grace its process is stopped and the chat is idle', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      env = makeSessionEnv({ holdPrefix: '!hold' });
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      await env.sessions.send(s.id, { text: '!hold one' });
      const driver = env.lastDriver();
      driver.interrupt = async () => undefined; // a wedged CLI: the cancel changes nothing
      await env.sessions.interrupt(s.id);
      expect(env.sessions.get(s.id).status).toBe('working');
      vi.advanceTimersByTime(WORKING_WATCHDOG.stopGraceMs + 100);
      for (let i = 0; i < 20; i++) await Promise.resolve();
      expect(env.sessions.get(s.id).status).toBe('idle');
      expect(driver.calls.map((c) => c.method)).toContain('stop');
    } finally { vi.useRealTimers(); }
  });
});

describe('IDX-665: no phantom "Stopped by you"; Esc sends the queue as one message', () => {
  const users = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user' && !m.queued);
  const queued = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user' && m.queued);
  const text = (m: { parts: Array<{ type: string; text?: string }> }) => m.parts.map((p) => p.text ?? '').join('');

  it('Grok-like CLI: Stop ends the turn and the CLI starts its next queued prompt; the Stop guard does not kill that turn later', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', grok: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'queued two' });
    const driver = env.lastDriver();
    // IDX-948: a Stop now takes Grok's queue back first. Here Grok keeps one the host cannot withdraw, so the 27 Oct sequence (it runs the next
    // prompt anyway) is still covered.
    driver.takeQueued = () => [];
    (driver as unknown as { cancelQueued: () => Promise<boolean> }).cancelQueued = async () => false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await env.sessions.interrupt(s.id); // the 27 Oct sequence: cancel, then Grok runs "queued two" at once, never leaving Working
    expect(env.sessions.get(s.id).status).toBe('working');
    expect(users(s.id).map(text)).toEqual(['!hold one', 'queued two']);
    // The stopped turn has its row, placed before the prompt that started after it.
    const all = env.sessions.messages(s.id).messages;
    const stopAt = all.findIndex((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped'));
    const twoAt = all.findIndex((m) => m.role === 'user' && text(m) === 'queued two');
    expect(stopAt).toBeGreaterThan(-1);
    expect(stopAt).toBeLessThan(twoAt);
    // WORKING_WATCHDOG.stopGraceMs later the guard sees Working: a NEW prompt runs, so it must not stop the CLI (it did on 27 Oct).
    vi.advanceTimersByTime(WORKING_WATCHDOG.stopGraceMs + 1000);
    await Promise.resolve();
    expect(env.sessions.get(s.id).status).toBe('working');
    expect(driver.calls.map((c) => c.method)).not.toContain("stop");
    expect(driver.calls.filter((c) => c.method === 'interrupt')).toHaveLength(1);
    expect(stoppedRows(s.id)).toHaveLength(1);
    vi.useRealTimers();
  });

  for (const kind of ['claude', 'gemini', 'grok'] as const) {
    it(`${kind}: 3 queued + takeQueued(redirect) keeps three messages, in order, no "Stopped by you" (IDX-1626)`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, grok: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold one' });
      for (const t of ['a', 'b', 'c']) await env.sessions.send(s.id, { text: t });
      expect(queued(s.id)).toHaveLength(3);
      const r = await env.sessions.takeQueued(s.id, 'redirect');
      expect(r.count).toBe(3);
      expect(queued(s.id)).toHaveLength(0);
      // One row each in the thread, never one row with the three texts.
      expect(users(s.id).map(text).slice(-3)).toEqual(['a', 'b', 'c']);
      expect(stoppedRows(s.id)).toHaveLength(0);
    });
    it(`${kind}: the agent is never given a joined text (IDX-1626)`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, grok: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold one' });
      for (const t of ['a', 'b', 'c']) await env.sessions.send(s.id, { text: t });
      await env.sessions.takeQueued(s.id, 'redirect');
      const sends = env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; bundle?: Array<{ text: string }> });
      expect(sends.some((x) => x.text.includes('---'))).toBe(false);
      if (kind === 'gemini') {
        // One input per turn: one send carrying the three messages, each its own.
        expect(sends.at(-1)!.bundle?.map((m) => m.text)).toEqual(['a', 'b', 'c']);
      } else {
        expect(sends.slice(-3).map((x) => x.text)).toEqual(['a', 'b', 'c']);
        expect(sends.slice(-3).some((x) => x.bundle !== undefined)).toBe(false);
      }
    });
  }
  it('claude: two queued messages with different pictures stay two messages, each with only its own pictures (IDX-1626)', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'text A', images: ['/p/a1.png', '/p/a2.png', '/p/a3.png'] });
    await env.sessions.send(s.id, { text: 'text B', images: ['/p/b1.png', '/p/b2.png'] });
    await env.sessions.takeQueued(s.id, 'redirect');
    const rows = users(s.id).slice(-2);
    expect(rows.map(text)).toEqual(['text A', 'text B']);
    expect(rows.map((m) => m.parts.filter((p) => p.type === 'image').length)).toEqual([3, 2]);
    const sends = env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; imagePaths?: string[] }).slice(-2);
    expect(sends.map((x) => [x.text, x.imagePaths])).toEqual([['text A', ['/p/a1.png', '/p/a2.png', '/p/a3.png']], ['text B', ['/p/b1.png', '/p/b2.png']]]);
  });
  it('gemini: two queued messages with different pictures: two rows, one bundled input with pictures per message (IDX-1626)', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'text A', images: ['/p/a1.png'] });
    await env.sessions.send(s.id, { text: 'text B', images: ['/p/b1.png', '/p/b2.png'] });
    await env.sessions.takeQueued(s.id, 'redirect');
    const rows = users(s.id).slice(-2);
    expect(rows.map(text)).toEqual(['text A', 'text B']);
    expect(rows.map((m) => m.parts.filter((p) => p.type === 'image').length)).toEqual([1, 2]);
    const last = env.lastDriver().calls.filter((c) => c.method === 'send').at(-1)!.args[0] as { bundle?: Array<{ text: string; imagePaths?: string[] }> };
    expect(last.bundle?.map((m) => [m.text, m.imagePaths])).toEqual([['text A', ['/p/a1.png']], ['text B', ['/p/b1.png', '/p/b2.png']]]);
  });
  for (const kind of ['gemini', 'grok'] as const) {
    it(`${kind}: Send now on the second of three queued messages sends that one in place of the reply; the others still wait (IDX-2065)`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, grok: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold one' });
      for (const t of ['a', '!hold b', 'c']) await env.sessions.send(s.id, { text: t });
      const b = queued(s.id).find((m) => text(m) === '!hold b')!;
      expect((await env.sessions.promoteQueued(s.id, b.id)).state).toBe('now');
      expect(users(s.id).filter((m) => m.queued !== true).map(text)).toEqual(['!hold one', '!hold b']);
      expect(queued(s.id).map(text)).toEqual(['a', 'c']);
      expect(stoppedRows(s.id)).toHaveLength(0);
      await expect(env.sessions.promoteQueued(s.id, b.id)).rejects.toThrow(SENDING.queue.gone);
    });
  }
  for (const kind of ['claude', 'gemini', 'grok'] as const) {
    it(`${kind}: takeQueued(stop) stops for real and pauses the queued messages; nothing runs after the Stop`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, grok: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold one' });
      await env.sessions.send(s.id, { text: 'x' });
      await env.sessions.send(s.id, { text: 'y' });
      const r = await env.sessions.takeQueued(s.id, 'stop');
      expect(r.count).toBe(2);
      expect(pausedMessages(env.sessions, s.id)[0]!.messages.map((m) => m.text)).toEqual(['x', 'y']);
      expect(env.sessions.get(s.id).status).toBe('idle');
      expect(users(s.id).map(text)).toEqual(['!hold one']);
      expect(stoppedRows(s.id)).toHaveLength(1);
    });
  }
});

describe('IDX-689: a message waiting behind a long step can go now without stopping that step', () => {
  const queuedNow = (id: string) => env.sessions.messages(id).messages.filter((m) => m.queued === true);
  it('claude: promoteQueued sends the waiting message as Send now; the step is not interrupted, no "Stopped by you"', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold install kokoro' });
    const q = await env.sessions.send(s.id, { text: 'status and eta??' });
    const driver = env.lastDriver();
    const r = await env.sessions.promoteQueued(s.id, q.messageId);
    expect(r.state).toBe('now');
    expect(r.messageId).not.toBe(q.messageId);
    expect(driver.calls.map((c) => c.method)).toContain('promoteQueued');
    expect(driver.calls.map((c) => c.method)).not.toContain('interrupt');
    expect(env.sessions.messages(s.id).messages.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text === 'status and eta??'))).toBe(true);
    expect(stoppedRows(s.id)).toHaveLength(0);
  });
  it('claude: a message the agent already read is reported, not sent twice', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    const r = await env.sessions.promoteQueued(s.id, 'not-queued-anymore');
    expect(r.state).toBe('read');
  });
  it('gemini (IDX holds the message): Send now on it stops the reply and sends it, not as a Stop (IDX-2065)', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold one' });
    const q = await env.sessions.send(s.id, { text: 'status?' });
    expect((await env.sessions.promoteQueued(s.id, q.messageId)).state).toBe('now');
    expect(queuedNow(s.id)).toHaveLength(0);
    expect(env.lastDriver().calls.filter((c) => c.method === 'send').at(-1)!.args[0]).toMatchObject({ text: 'status?', redirect: true });
    expect(stoppedRows(s.id)).toHaveLength(0);
  });
  it('IDX-1183: each queued message is delivered once after takeQueued(redirect)', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'a' });
    await env.sessions.send(s.id, { text: 'b' });
    await env.sessions.takeQueued(s.id, 'redirect');
    const driver = env.lastDriver();
    const sends = driver.calls.filter((c) => c.method === 'send').map((c) => String((c.args[0] as { text?: string } | undefined)?.text ?? ''));
    // Each was queued once, withdrawn, and sent again by itself: two sends each, never a joined text.
    expect(sends.filter((t) => t === 'a')).toEqual(['a', 'a']);
    expect(sends.filter((t) => t === 'b')).toEqual(['b', 'b']);
    expect(sends.some((t) => t.includes('---'))).toBe(false);
    const live = env.sessions.messages(s.id).messages.filter((m) => m.role === 'user' && !m.queued);
    const texts = live.map((m) => m.parts.map((p) => (p.type === 'text' ? p.text ?? '' : '')).join(''));
    expect(texts.filter((t) => t === 'a' || t === 'b')).toEqual(['a', 'b']);
    expect(driver.calls.filter((c) => c.method === 'cancelQueued').length).toBeGreaterThan(0);
  });
  it('claude: Esc with messages queued sends them as Send now (the running step is not killed)', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'a' });
    await env.sessions.takeQueued(s.id, 'redirect');
    expect(env.lastDriver().calls.map((c) => c.method)).not.toContain('interrupt');
  });
});
