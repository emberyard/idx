import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Session } from '@idx/protocol/schemas';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { ConnContext } from '../app';
import type { Connection } from '../connection';
import { enqueue, readOutbox, writeOutbox } from '../outbox';
import { ChatScreen } from './Chat';
import { NO_SAFETY, usePhone } from '../store';
import { usePrs } from '../ship';

/**
 * IDX-1196: the outbox flush must not write back the queue it closed over.
 * A send for the head can still be in flight when a later message is queued (the Mac dropped offline).
 */
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = { id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Outbox', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function seedOnline() {
  writeOutbox({ s1: ['a'] });
  usePhone.setState({
    conn: 'online', projects: [project], sessions: { s1: session }, attention: [], snoozes: [], profiles: [],
    chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } }, safety: NO_SAFETY, results: {}, waiting: {},
  });
}

/** The flush's submit holds `sending`, so the composer button will not take another message. Same write as send() when offline. */
function queueOffline(text: string) {
  const box = screen.getByTestId('composer');
  fireEvent.change(box, { target: { value: text } });
  const btn = screen.queryByTestId('send') as HTMLButtonElement | null;
  if (btn && !btn.disabled) {
    fireEvent.click(btn);
    return;
  }
  const next = enqueue(readOutbox(), 's1', text);
  writeOutbox(next);
}

afterEach(() => {
  cleanup();
  writeOutbox({});
  usePrs.setState({ byChat: {}, fixSentAt: {} });
  usePhone.setState({ conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, waiting: {} });
});

describe('outbox flush', () => {
  let gate: ReturnType<typeof deferred>;
  let call: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    gate = deferred();
    call = vi.fn(async (method: string) => {
      if (method === 'session.send') return gate.promise;
      if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
      return null;
    });
  });

  const renderChat = () => render(<ConnContext.Provider value={{ call } as unknown as Connection}><ChatScreen id="s1" /></ConnContext.Provider>);
  const sends = () => call.mock.calls.filter(([method]) => method === 'session.send');

  it('keeps a message queued while the head send was in flight', async () => {
    seedOnline();
    renderChat();
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.send', { id: 's1', input: { text: 'a', clientId: expect.any(String) } }));
    act(() => { usePhone.setState({ conn: 'offline' }); });
    expect(screen.getByTestId('composer-offline')).toBeInTheDocument();
    queueOffline('b');
    expect(readOutbox().s1).toEqual(['a', 'b']);
    expect(sends()).toHaveLength(1);
    await act(async () => { gate.resolve({}); });
    expect(readOutbox().s1).toEqual(['b']);
    expect(sends()).toHaveLength(1);
  });

  it('does not wipe newer items when the sent text is no longer queued', async () => {
    seedOnline();
    renderChat();
    await waitFor(() => expect(sends()).toHaveLength(1));
    act(() => { usePhone.setState({ conn: 'offline' }); });
    writeOutbox({ s1: ['b'] });
    await act(async () => { gate.resolve({}); });
    expect(readOutbox().s1).toEqual(['b']);
  });

  it('shows a non-reachability error, moves the refused item out of the queue and keeps it with Retry (ticket 1818)', async () => {
    seedOnline();
    renderChat();
    await waitFor(() => expect(sends()).toHaveLength(1));
    await act(async () => { gate.reject(new RpcError(RpcErrorCode.InvalidParams, 'no')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('no');
    expect(readOutbox().s1 ?? []).toEqual([]);
    expect(screen.getByTestId('send-retry')).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(sends()).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('no');
  });

  it('keeps a reachability failure queued and does not show that error', async () => {
    seedOnline();
    renderChat();
    await waitFor(() => expect(sends()).toHaveLength(1));
    await act(async () => { gate.reject(new Error('offline')); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(readOutbox().s1).toEqual(['a']);
    expect(sends()).toHaveLength(1);
    expect(screen.getByTestId('composer-queued')).toBeInTheDocument();
  });
});
