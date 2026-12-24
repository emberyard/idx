import { describe, expect, it, vi } from 'vitest';
import { SEND_LATENCY } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { createSendQueue, outgoingOf, type OutboxStorage, type SendLink } from '../src/outbox.ts';
import { mainRows } from '../src/thread.ts';
import { lastAnswerText } from '../src/chatMenu.ts';

const mem = (): OutboxStorage => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

function world(over: Partial<SendLink> = {}) {
  let at = 1_000_000;
  let up = false;
  const send = vi.fn(async () => ({}));
  const link: SendLink = { online: () => up, putPicture: async () => 'p', send, arrived: async () => 'no', ...over };
  const storage = mem();
  const q = createSendQueue(link, { key: 'q', now: () => at });
  q.open(storage);
  return { q, send, storage, later: (ms: number) => { at += ms; }, online: async (on = true) => { up = on; q.kick(); await tick(); } };
}

describe('ticket 1920', () => {
  it('an old waiting message does not go by itself; Send sends it under the same id, also after a restart', async () => {
    const w = world();
    const r = w.q.add('c', { text: 'old' });
    w.later(SEND_LATENCY.resendAheadMs);
    await w.online(false);
    w.q.open(w.storage);
    await w.online();
    expect(w.send).not.toHaveBeenCalled();
    expect(w.q.items()[0]).toMatchObject({ state: 'failed', held: true });
    w.q.retry(w.q.items()[0]!.clientId);
    await tick();
    expect(w.send).toHaveBeenCalledWith('c', { text: 'old', clientId: r.ok ? r.clientId : '' });
  });

  it('a held one does not block a newer one', async () => {
    const w = world();
    w.q.add('c', { text: 'old' });
    w.later(SEND_LATENCY.resendAheadMs);
    w.q.add('c', { text: 'new' });
    await w.online();
    expect(w.send.mock.calls.map((c) => (c as unknown as [string, { text: string }])[1].text)).toEqual(['new']);
  });

  it('one that was already tried can be removed', async () => {
    const w = world({ send: vi.fn(async () => { throw new Error('offline'); }) });
    const r = w.q.add('c', { text: 'x' });
    await w.online();
    const id = r.ok ? r.clientId : '';
    expect(w.q.items()[0]).toMatchObject({ state: 'queued', triedAt: expect.any(Number) });
    expect(w.q.remove(id)?.text).toBe('x');
    expect(w.q.items()).toEqual([]);
    await w.online(false);
  });

  it('an old "Send now" leaves the message where it waits on the Mac', async () => {
    const takeBack = vi.fn(async () => 'free' as const);
    const w = world({ takeBack });
    w.q.add('c', { text: 'x', delivery: 'now', replaces: { id: 'm', ts: 1 } });
    w.later(SEND_LATENCY.resendAheadMs);
    await w.online();
    expect(takeBack).not.toHaveBeenCalled();
    expect(w.send).not.toHaveBeenCalled();
    expect(w.q.items()).toEqual([]);
  });

  it('a row that arrived takes the bubble away, whatever it said', () => {
    const m = { clientId: 'k', chatId: 'c', text: 'x', pictures: [], at: 0, state: 'failed' as const };
    expect(outgoingOf([m], 'c', [{ id: 'row', role: 'user', clientId: 'k' }])).toEqual({ items: [], there: [m] });
    expect(outgoingOf([m], 'c', []).items).toEqual([m]);
  });

  it('a helper\'s words are never the main chat\'s', () => {
    const msg = (id: string, text: string, parentToolUseId?: string) => ({ id, sessionId: 's', role: 'assistant', ts: 1, parts: [{ type: 'text', text }], ...(parentToolUseId ? { parentToolUseId } : {}) }) as Message;
    const rows = [msg('a', 'main'), msg('b', 'helper', 'toolu_1')];
    expect(mainRows(rows).map((m) => m.id)).toEqual(['a']);
    expect(lastAnswerText(rows)).toBe('main');
  });
});
