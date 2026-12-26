import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, Session } from '@idx/protocol/schemas';
import { SEND_LATENCY } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { ConnContext } from '../app';
import type { Connection } from '../connection';
import { openOutbox, sendQueue } from '../outbox';
import { ChatScreen } from './Chat';
import { NO_SAFETY, usePhone } from '../store';

/** Ticket 1920: the web page sends through the shared queue: nothing twice, nothing lost, nothing old by itself. */
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = { id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Outbox', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;

function seed(conn: 'online' | 'offline') {
  usePhone.setState({
    conn, projects: [project], sessions: { s1: session }, attention: [], snoozes: [], profiles: [],
    chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } }, safety: NO_SAFETY, results: {}, waiting: {},
  });
}
const mount = (send: (p: unknown) => Promise<unknown>) => {
  const call = vi.fn(async (m: string, p: unknown) => (m === 'session.send' ? send(p) : m === 'session.messages' ? { messages: [], pendingPermissions: [] } : null));
  render(<ConnContext.Provider value={{ call } as unknown as Connection}><ChatScreen id="s1" /></ConnContext.Provider>);
  return () => call.mock.calls.filter(([m]) => m === 'session.send').map(([, p]) => (p as { input: { text: string; clientId: string } }).input);
};
const type = (text: string) => { fireEvent.change(screen.getByTestId('composer'), { target: { value: text } }); fireEvent.click(screen.getByTestId('send')); };

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  openOutbox();
  usePhone.setState({ conn: 'connecting', sessions: {}, chats: {} });
});

describe('web phone send queue', () => {
  it('a cut socket is not a refusal: the message waits and goes again under the same id', async () => {
    seed('online');
    let cut = true;
    const sends = mount(async () => { if (cut) { cut = false; throw new RpcError(RpcErrorCode.Closed, 'Connection closed'); } return {}; });
    type('a');
    await waitFor(() => expect(screen.getByTestId('composer-queued')).toBeInTheDocument());
    expect(screen.queryByTestId('send-retry')).toBeNull();
    await act(async () => { sendQueue.kick(); });
    expect(sends()).toHaveLength(2);
    expect(sends()[1]!.clientId).toBe(sends()[0]!.clientId);
  });

  it('a refused message stays on this phone with Retry, also after a reload', async () => {
    seed('online');
    mount(async () => { throw new RpcError(RpcErrorCode.InvalidParams, 'no'); });
    type('b');
    expect(await screen.findByTestId('send-retry')).toBeInTheDocument();
    openOutbox();
    expect(sendQueue.items().map((m) => [m.text, m.state])).toEqual([['b', 'failed']]);
  });

  it('a message of the old list waits for a tap, then goes once', async () => {
    window.localStorage.setItem(PHONE_WEB.outbox.key, JSON.stringify({ s1: ['old words'] }));
    openOutbox();
    seed('online');
    const sends = mount(async () => ({}));
    expect(await screen.findByTestId('send-retry')).toBeInTheDocument();
    expect(sends()).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByTestId('send-retry')); });
    expect(sends()).toHaveLength(1);
    expect(window.localStorage.getItem(PHONE_WEB.outbox.key)).toBeNull();
  });

  it('typed while the Mac is away, sent when it is back; not by itself after the limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      seed('offline');
      const sends = mount(async () => ({}));
      act(() => { sendQueue.add('s1', { text: 'later' }); });
      vi.setSystemTime(Date.now() + SEND_LATENCY.resendAheadMs);
      await act(async () => { usePhone.setState({ conn: 'online' }); });
      expect(sends()).toHaveLength(0);
      expect(screen.getByTestId('send-retry')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
});
