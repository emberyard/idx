import type * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';

/** The queue file of the version before ticket 1899, in the cache folder. */
const mockOld = { text: '', exists: false };
jest.mock('expo-file-system', () => ({
  File: class {
    get exists() { return mockOld.exists; }
    textSync() { return mockOld.text; }
    delete() { mockOld.text = ''; mockOld.exists = false; }
  },
  Directory: class { exists = false; create() {} list() { return []; } },
  Paths: { cache: {}, document: {} },
}));

import { ChatV2 } from '../src/screens/ChatV2';
import { closeSender, openSender, sendQueue } from '../src/sender';
import { keptStorage } from '../src/phoneStore';
import { useApp } from '../src/store';
import { dropMac, liveMac } from './liveMac';
import { phoneOutbox } from './queue';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => render(<SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>);
const session = (id: string): Session => ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1, permissionMode: 'ask' } as unknown as Session);

/** Messages of a chat still on this phone: waiting, on their way, or refused. */
const held = (id: string): string[] => sendQueue.items().filter((m) => m.chatId === id && m.state !== 'sent').map((m) => m.text);
/** What the phone keeps on disk, in memory here. */
const disk = new Map<string, string>();

describe('queued sends', () => {
  jest.setTimeout(30_000);
  let sends: Array<{ id?: string; input?: { text?: string } }> = [];
  let sendImpl: (params: { id?: string; input?: { text?: string } }) => Promise<unknown> = async () => ({});
  const conn = {
    call: jest.fn(async (method: string, params: { id?: string; input?: { text?: string } }) => {
      if (method === 'session.send') { sends.push(params); return sendImpl(params); }
      if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
      if (method === 'voice.status') return { ready: false, reason: 'noEngine' };
      return null;
    }),
  } as unknown as Connection;

  beforeEach(() => {
    disk.clear();
    mockOld.text = '';
    mockOld.exists = false;
    jest.spyOn(keptStorage, 'getItem').mockImplementation((k) => disk.get(k) ?? null);
    jest.spyOn(keptStorage, 'setItem').mockImplementation((k, v) => { disk.set(k, v); });
    jest.spyOn(keptStorage, 'removeItem').mockImplementation((k) => { disk.delete(k); });
    sends = [];
    sendImpl = async () => ({});
    useApp.setState({
      conn: 'online', hosts: [], projects: [], attention: [], snoozes: [], safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
      sessions: { s: session('s'), a: session('a'), b: session('b') }, chats: {},
    });
  });
  afterEach(async () => {
    await cleanup();
    dropMac();
    jest.restoreAllMocks();
  });
  /** Opens a chat with these messages already typed and waiting; the app's sender takes them. */
  const open = async (id: string, waiting: Array<[string, string]>) => {
    liveMac(conn);
    await act(async () => { for (const [chat, text] of waiting) phoneOutbox.enqueue(chat, text); });
    return wrap(<ChatV2 id={id} conn={conn} />);
  };

  it('keeps the queue in order when the Mac is unreachable', async () => {
    sendImpl = async () => { throw new Error('offline'); };
    await open('s', [['s', 'first'], ['s', 'second']]);
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]?.input?.text).toBe('first');
    expect(held('s')).toEqual(['first', 'second']);
  });

  it('leaves the message queued until the send finishes, then drops it', async () => {
    let release: (value: unknown) => void = () => undefined;
    sendImpl = () => new Promise((resolve) => { release = resolve; });
    await open('s', [['s', 'hold']]);
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(held('s')).toEqual(['hold']);
    await act(async () => { release({}); });
    await waitFor(() => expect(held('s')).toEqual([]));
  });

  // Ticket 1899: a refused message is never dropped; it stays with Retry until the person removes it.
  it('a hard failure keeps the message, marked failed, and sends it once', async () => {
    sendImpl = async () => { throw new Error('nope'); };
    await open('s', [['s', 'kept']]);
    await waitFor(() => expect(screen.getByTestId('outgoing-failed')).toBeTruthy());
    expect(sends).toHaveLength(1);
    expect(phoneOutbox.failed()).toEqual(['s']);
    expect(held('s')).toEqual(['kept']);
  });

  it('sends the chat that queued the text when the open chat changes mid-send', async () => {
    let release: (value: unknown) => void = () => undefined;
    sendImpl = () => new Promise((resolve) => { release = resolve; });
    const view = await open('a', [['a', 'for-a']]);
    await waitFor(() => expect(sends).toHaveLength(1));
    await view.rerender(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="b" conn={conn} /></SafeAreaProvider>);
    await act(async () => { release({}); });
    await waitFor(() => expect(held('a')).toEqual([]));
    expect(sends[0]?.id).toBe('a');
    expect(held('b')).toEqual([]);
  });

  it('does not keep the previous chat in the composer or the queue when the chat changes', async () => {
    sendImpl = () => new Promise(() => undefined);
    const view = await open('a', [['a', 'only-a']]);
    await waitFor(() => expect(screen.getByText('only-a')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('composer'), 'draft for a');
    await act(async () => { await Promise.resolve(); });
    await view.rerender(<SafeAreaProvider initialMetrics={frame}><ChatV2 key="b" id="b" conn={conn} /></SafeAreaProvider>);
    await act(async () => { await Promise.resolve(); });
    await waitFor(() => expect(screen.queryByText('only-a')).toBeNull());
    expect(screen.getByTestId('composer').props.value).toBe('');
    expect(held('a')).toEqual(['only-a']);
  });

  it('reads the queue back from disk, in the order typed', async () => {
    useApp.setState({ conn: 'offline' });
    liveMac(conn);
    for (const text of ['one', 'two', 'three']) phoneOutbox.enqueue('disk', text);
    closeSender();
    expect(held('disk')).toEqual([]);
    openSender();
    expect(held('disk')).toEqual(['one', 'two', 'three']);
    expect(sends).toHaveLength(0);
  });

  it('takes over the queue file of the version before, once, and deletes it', () => {
    useApp.setState({ conn: 'offline' });
    mockOld.text = JSON.stringify({ s1: ['hello'] });
    mockOld.exists = true;
    liveMac(conn);
    expect(held('s1')).toEqual(['hello']);
    expect(mockOld.exists).toBe(false);
  });
});
