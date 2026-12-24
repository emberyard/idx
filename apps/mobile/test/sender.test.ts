import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { setLiveConnection } from '../src/live';
import { openPhoneStore } from '../src/phoneStore';
import { closeSender, kickSender, openSender, sendMessage, sendQueue } from '../src/sender';
import { useApp } from '../src/store';

/** The one sender of the app (ticket 1899): kept while the Mac is away, in order, once, each to its own chat; a refused message stays. */
type Sent = { id: string; input: { text: string; clientId: string } };
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
let sends: Sent[] = [];
let answer: (p: Sent) => Promise<unknown> = async () => ({});
let state: 'online' | 'offline' = 'online';
const mac = { get state() { return state; }, call: jest.fn(async (m: string, p: Sent) => (m === 'session.send' ? (sends.push(p), answer(p)) : { messages: [], pendingPermissions: [] })) };
const kept = () => sendQueue.items().filter((m) => m.state !== 'sent').map((m) => [m.chatId, m.text, m.state]);

beforeEach(() => {
  sends = [];
  answer = async () => ({});
  state = 'online';
  useApp.setState({ compat: { features: new Set(['send.clientId']) } as never, chats: {}, attention: [] });
  openPhoneStore('http://sender-test');
  openSender();
  setLiveConnection(mac as never);
});
afterEach(() => { for (const m of sendQueue.items()) sendQueue.remove(m.clientId); closeSender(); setLiveConnection(null); });

describe('the phone sender', () => {
  it('keeps messages while the Mac is away, then sends them in order', async () => {
    state = 'offline';
    sendMessage('a', { text: 'first' });
    sendMessage('a', { text: 'second' });
    await settle();
    expect(sends).toHaveLength(0);
    expect(kept()).toEqual([['a', 'first', 'queued'], ['a', 'second', 'queued']]);
    state = 'online';
    kickSender();
    await settle();
    expect(sends.map((s) => [s.id, s.input.text])).toEqual([['a', 'first'], ['a', 'second']]);
    expect(kept()).toEqual([]);
  });

  it('a send cut on the way goes again under the same id', async () => {
    answer = async () => { throw new RpcError(RpcErrorCode.Closed, 'Connection closed'); };
    sendMessage('a', { text: 'once' });
    await settle();
    answer = async () => ({});
    kickSender();
    await settle();
    expect(sends.map((s) => s.input.text)).toEqual(['once', 'once']);
    expect(sends[1]!.input.clientId).toBe(sends[0]!.input.clientId);
    expect(kept()).toEqual([]);
  });

  it('a message the Mac refuses stays on the phone and does not hold the next one', async () => {
    answer = async (p) => { if (p.input.text === 'no') throw new RpcError(RpcErrorCode.Forbidden, 'Refused.'); return {}; };
    sendMessage('a', { text: 'no' });
    sendMessage('a', { text: 'yes' });
    await settle();
    expect(kept()).toEqual([['a', 'no', 'failed']]);
    expect(sends.map((s) => s.input.text)).toEqual(['no', 'yes']);
  });
});
