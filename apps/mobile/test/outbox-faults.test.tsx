import type * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';

const mockState = { text: '', exists: false, defer: false };
const mockWrites: Array<{ value: string; resolve: () => void }> = [];
jest.mock('expo-file-system', () => ({
  File: class {
    constructor(_dir: unknown, _name: string) {}
    get exists() { return mockState.exists; }
    textSync() { return mockState.text; }
    write(value: string) {
      if (!mockState.defer) {
        mockState.text = value;
        mockState.exists = true;
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => { mockWrites.push({ value, resolve }); });
    }
    delete() { mockState.text = ''; mockState.exists = false; }
  },
  Paths: { cache: {} },
}));

import { ChatV2, phoneOutbox } from '../src/screens/ChatV2';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => render(<SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>);
const session = (id: string): Session => ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1, permissionMode: 'ask' } as unknown as Session);

function drain(): void {
  for (const id of Object.keys(phoneOutbox.all())) {
    while (phoneOutbox.shift(id)) { /* empty */ }
  }
}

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
    drain();
    sends = [];
    sendImpl = async () => ({});
    mockWrites.splice(0, mockWrites.length);
    mockState.defer = false;
    useApp.setState({
      conn: 'online', hosts: [], projects: [], attention: [], snoozes: [], safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
      sessions: { s: session('s'), a: session('a'), b: session('b') }, chats: {},
    });
  });
  afterEach(async () => {
    mockState.defer = false;
    for (const w of mockWrites.splice(0, mockWrites.length)) w.resolve();
    await act(async () => { await Promise.resolve(); });
    await cleanup();
    drain();
  });

  it('keeps the queue in order when the Mac is unreachable', async () => {
    sendImpl = async () => { throw new Error('offline'); };
    phoneOutbox.enqueue('s', 'first');
    phoneOutbox.enqueue('s', 'second');
    await wrap(<ChatV2 id="s" conn={conn} />);
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]?.input?.text).toBe('first');
    expect(phoneOutbox.replay('s')).toEqual(['first', 'second']);
  });

  it('leaves the message queued until the send finishes, then drops it', async () => {
    let release: (value: unknown) => void = () => undefined;
    sendImpl = () => new Promise((resolve) => { release = resolve; });
    phoneOutbox.enqueue('s', 'hold');
    await wrap(<ChatV2 id="s" conn={conn} />);
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(phoneOutbox.replay('s')).toEqual(['hold']);
    await act(async () => { release({}); });
    await waitFor(() => expect(phoneOutbox.replay('s')).toEqual([]));
  });

  it('drops a message only after a hard failure', async () => {
    sendImpl = async () => { throw new Error('nope'); };
    phoneOutbox.enqueue('s', 'gone');
    await wrap(<ChatV2 id="s" conn={conn} />);
    await waitFor(() => expect(phoneOutbox.replay('s')).toEqual([]));
    expect(sends).toHaveLength(1);
    expect(screen.getByTestId('chat-error')).toBeTruthy();
  });

  it('sends the chat that queued the text when the open chat changes mid-send', async () => {
    let release: (value: unknown) => void = () => undefined;
    sendImpl = () => new Promise((resolve) => { release = resolve; });
    phoneOutbox.enqueue('a', 'for-a');
    const view = await wrap(<ChatV2 id="a" conn={conn} />);
    await waitFor(() => expect(sends).toHaveLength(1));
    await view.rerender(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="b" conn={conn} /></SafeAreaProvider>);
    await act(async () => { release({}); });
    await waitFor(() => expect(phoneOutbox.replay('a')).toEqual([]));
    expect(sends[0]?.id).toBe('a');
    expect(phoneOutbox.replay('b')).toEqual([]);
  });

  it('does not keep the previous chat in the composer or the queue when the chat changes', async () => {
    sendImpl = () => new Promise(() => undefined);
    phoneOutbox.enqueue('a', 'only-a');
    const view = await wrap(<ChatV2 key="a" id="a" conn={conn} />);
    await waitFor(() => expect(screen.getByText('only-a')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('composer'), 'draft for a');
    await act(async () => { await Promise.resolve(); });
    await view.rerender(<SafeAreaProvider initialMetrics={frame}><ChatV2 key="b" id="b" conn={conn} /></SafeAreaProvider>);
    await act(async () => { await Promise.resolve(); });
    await waitFor(() => expect(screen.queryByText('only-a')).toBeNull());
    expect(screen.getByTestId('composer').props.value).toBe('');
    expect(phoneOutbox.replay('a')).toEqual(['only-a']);
  });

  it('reads the queue back from disk and does not let an older write finish last', async () => {
    mockState.text = JSON.stringify({ s1: ['hello'] });
    mockState.exists = true;
    jest.isolateModules(() => {
      // A fresh module so the disk read at startup sees the saved queue.
      const loaded = require('../src/screens/ChatV2') as typeof import('../src/screens/ChatV2');
      expect(loaded.phoneOutbox.replay('s1')).toEqual(['hello']);
    });

    mockState.defer = true;
    mockState.text = '';
    mockState.exists = false;
    mockWrites.splice(0, mockWrites.length);
    phoneOutbox.enqueue('disk', 'one');
    phoneOutbox.enqueue('disk', 'two');
    phoneOutbox.enqueue('disk', 'three');
    await act(async () => { await Promise.resolve(); });
    // One write at a time: the first is still on its way, the two later values wait and only the newest is written.
    expect(mockWrites).toHaveLength(1);
    expect(JSON.parse(mockWrites[0]!.value)).toEqual({ disk: ['one'] });
    mockWrites[0]!.resolve();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(mockWrites).toHaveLength(2);
    expect(JSON.parse(mockWrites[1]!.value)).toEqual({ disk: ['one', 'two', 'three'] });
    mockWrites[1]!.resolve();
    await act(async () => { await Promise.resolve(); });
  });
});
