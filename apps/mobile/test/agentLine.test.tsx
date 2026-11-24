import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { AGENT_PRESENCE, PHONE_CHAT_LAB_ID } from '@idx/protocol/config';
import type { Profile, Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { useApp } from '../src/store';

/**
 * Ticket 1387: on the iPhone, a chat whose agent is switched off on the Mac (or not installed there) shows one plain line where the message
 * box was, instead of a send that fails with the start error. Invented names.
 */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = { id: 's', projectId: 'p', kind: 'grok', profileId: 'grok', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, permissionMode: 'ask' } as unknown as Session;
const setup = (grok: Record<string, unknown>) => useApp.setState({
  conn: 'online', hosts: [], sessions: { s: session }, projects: [], attention: [], labs: [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }] as never,
  chats: { s: { messages: [], pending: [], streaming: {}, loaded: true } }, safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
  profiles: [{ id: 'personal', provider: 'claude' }, { id: 'grok', provider: 'grok', ...grok }] as unknown as Profile[],
} as never);
const conn = { call: jest.fn(async (method: string) => (method === 'session.messages' ? { messages: [], pendingPermissions: [] } : method === 'account.models' ? { models: [] } : {})) } as unknown as Connection;

describe('iPhone: a chat on an agent that cannot run', () => {
  jest.setTimeout(30_000);
  afterEach(() => { cleanup(); });
  it('switched off on the Mac: the line, no message box', async () => {
    setup({ available: false, off: true });
    await render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={conn} /></SafeAreaProvider>);
    expect(await screen.findByText(AGENT_PRESENCE.phoneOffLine('Grok'))).toBeTruthy();
    expect(screen.getByTestId('agent-line-off')).toBeTruthy();
  });
  it('not installed on the Mac: its own line', async () => {
    setup({ available: false });
    await render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={conn} /></SafeAreaProvider>);
    expect(await screen.findByText(AGENT_PRESENCE.phoneMissingLine('Grok'))).toBeTruthy();
  });
});
