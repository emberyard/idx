import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_LAB_ID, PHONE_CHAT_V2 } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';

jest.mock('expo-file-system', () => {
  class File {
    constructor(_dir: unknown, _name: string) { /* the outbox keeps its own memory copy */ }
    get exists(): boolean { return false; }
    async write(): Promise<void> { /* tests never read the file back */ }
    async text(): Promise<string> { return ''; }
    delete(): void { /* nothing stored */ }
  }
  return { File, Paths: { cache: {} } };
});

import { ChatScreen } from '../src/screens/Chat';
import { phoneOutbox } from '../src/screens/ChatV2';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (over: Partial<Session> = {}): Session => ({ id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, ...over } as Session);
const on = [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }];

function drain(): void {
  for (const id of Object.keys(phoneOutbox.all())) while (phoneOutbox.shift(id)) { /* empty */ }
}

function connWith(send: (text: string) => Promise<void>): { conn: Connection; texts: string[] } {
  const texts: string[] = [];
  const conn = {
    call: jest.fn(async (method: string, params: { input?: { text?: string } }) => {
      if (method === 'session.send') {
        const text = params.input?.text ?? '';
        texts.push(text);
        await send(text);
        return {};
      }
      if (method === 'session.messages') {
        const chat = useApp.getState().chats.s;
        return { messages: chat?.messages ?? [], pendingPermissions: chat?.pending ?? [] };
      }
      if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
      return null;
    }),
  } as unknown as Connection;
  return { conn, texts };
}

async function typeSend(text: string): Promise<void> {
  await fireEvent.changeText(screen.getByTestId('composer'), text);
  await fireEvent.press(screen.getByTestId('send'));
}

describe('offline send queue', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { await cleanup(); drain(); jest.useRealTimers(); });

  it('sends every queued chat v2 text in order, and a reachability failure keeps the oldest one first', async () => {
    let fail = 0;
    const { conn, texts } = connWith(async () => {
      fail += 1;
      if (fail === 1) throw new Error('socket hang up');
    });
    useApp.setState({
      conn: 'offline', hosts: [], sessions: { s: session() }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
    });
    await render(<SafeAreaProvider initialMetrics={frame}><ChatScreen id="s" conn={conn} /></SafeAreaProvider>);
    await typeSend('older');
    await typeSend('fresh');
    expect(screen.getAllByText('older').length).toBeGreaterThan(0);
    expect(screen.getAllByText('fresh').length).toBeGreaterThan(0);
    await act(async () => { useApp.setState({ conn: 'online' }); });
    await waitFor(() => expect(texts).toEqual(['older', 'older', 'fresh']));
    await waitFor(() => expect(screen.queryByTestId('queued-bubble')).toBeNull());
  });

  it('queues a message typed while online when the Mac is not reachable, and a refusal is not queued', async () => {
    let mode: 'hang' | 'forbid' = 'hang';
    let n = 0;
    const { conn, texts } = connWith(async () => {
      n += 1;
      if (mode === 'hang' && n === 1) throw new Error('socket hang up');
      if (mode === 'forbid') throw new Error('forbidden');
    });
    useApp.setState({
      conn: 'online', hosts: [], sessions: { s: session() }, projects: [], attention: [], labs: on as never,
      chats: { s: { messages: [], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
    });
    await render(<SafeAreaProvider initialMetrics={frame}><ChatScreen id="s" conn={conn} /></SafeAreaProvider>);
    await typeSend('typed');
    await waitFor(() => expect(texts).toEqual(['typed', 'typed']));
    await waitFor(() => expect(screen.queryByTestId('queued-bubble')).toBeNull());
    mode = 'forbid';
    await typeSend('nope');
    await waitFor(() => expect(screen.getByText('This phone cannot do that.')).toBeTruthy());
    expect(texts.filter((t) => t === 'nope')).toEqual(['nope']);
    expect(screen.queryByTestId('queued-bubble')).toBeNull();
  });

  it('flushes every chat v1 text, shows a refusal instead of queueing it, and does not send blank text', async () => {
    let n = 0;
    const { conn, texts } = connWith(async () => {
      n += 1;
      if (n === 1) throw new Error('forbidden by policy');
    });
    useApp.setState({
      conn: 'offline', hosts: [], sessions: { s: session() }, projects: [], attention: [], labs: null,
      chats: { s: { messages: [], pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
    });
    await render(<SafeAreaProvider initialMetrics={frame}><ChatScreen id="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.changeText(screen.getByTestId('composer'), '   ');
    expect(screen.getByTestId('send').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId('send'));
    expect(texts).toEqual([]);
    await typeSend('bad');
    await typeSend('good');
    await act(async () => { useApp.setState({ conn: 'online' }); });
    await waitFor(() => expect(texts).toEqual(['bad', 'good']));
    expect(screen.getByText(PHONE_CHAT_V2.errorRules[0]!.text)).toBeTruthy();
    expect(texts.filter((t) => t === 'bad')).toHaveLength(1);
  });
});
