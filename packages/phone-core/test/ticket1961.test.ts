import { describe, expect, it } from 'vitest';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { createSendQueue } from '../src/outbox';

/** Ticket 1961: Retry and Ask to fix never put a second copy of the same words in the queue. */
describe('add with once', () => {
  const make = (online: () => boolean, send: () => Promise<unknown>) => {
    const disk = new Map<string, string>();
    const queue = createSendQueue({ online, putPicture: async () => 'p', send, arrived: async () => 'no' }, { key: 'q' });
    queue.open({ getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => { disk.set(k, v); }, removeItem: (k) => { disk.delete(k); } });
    return queue;
  };

  it('a second tap while the Mac is away adds nothing', () => {
    const queue = make(() => false, async () => ({}));
    const a = queue.add('s', { text: 'build it', once: true });
    const b = queue.add('s', { text: 'build it', once: true });
    expect(queue.items()).toHaveLength(1);
    expect(b).toEqual(a);
    queue.add('other', { text: 'build it', once: true });
    queue.add('s', { text: 'build it' }); // typed in the box: the person may say it twice
    expect(queue.items()).toHaveLength(3);
  });

  it('a refused one is tried again under the same id', async () => {
    let calls = 0;
    const queue = make(() => true, async () => { calls += 1; if (calls === 1) throw new RpcError(RpcErrorCode.Forbidden, 'no'); return new Promise(() => undefined); });
    const a = queue.add('s', { text: 'build it', once: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(queue.items()[0]?.state).toBe('failed');
    const b = queue.add('s', { text: 'build it', once: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(b).toEqual(a);
    expect(queue.items()).toHaveLength(1);
    expect(calls).toBe(2);
  });
});
