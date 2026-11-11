import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Message, Session } from '@idx/protocol/schemas';
import { InboxScreen } from '../src/screens/Inbox';
import { ChatScreen } from '../src/screens/Chat';
import { TabBar } from '../src/tabs';
import { useApp } from '../src/store';

// IDX-1164 (wave 3, lane K5): the three unreachable native screens are gone (ComingSoon had no importer; Activity and Search rendered only for tabs
// nothing sets), and what stays reachable with the labs off (Inbox v1, Chat v1) still renders.
declare const require: (id: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare const __dirname: string;
const fs = require('node:fs') as { existsSync(p: string): boolean; readdirSync(p: string, o: { recursive: true }): string[]; readFileSync(p: string, e: 'utf8'): string };
const path = require('node:path') as { join(...p: string[]): string };
const SRC = path.join(__dirname, '..', 'src');
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describe('dead native screens', () => {
  afterEach(async () => { await cleanup(); });

  it('the files are gone and nothing imports or names them', () => {
    for (const f of ['ComingSoon', 'Activity', 'Search']) expect(fs.existsSync(path.join(SRC, 'screens', `${f}.tsx`))).toBe(false);
    const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f));
    for (const f of files) {
      const text = fs.readFileSync(path.join(SRC, f), 'utf8');
      expect(text).not.toMatch(/screens\/(ComingSoon|Activity|Search)['"]/);
      expect(text).not.toMatch(/\b(ActivityScreen|SearchScreen|ComingSoon)\b/);
      expect(text).not.toMatch(/tab:\s*'(search|activity)'|goTab\(\s*'(search|activity)'|setTab\(\s*'(search|activity)'/);
    }
  });

  it('the tab bar offers Inbox and Projects only, so no press can reach the removed tabs', async () => {
    useApp.setState({ conn: 'online', hosts: [], sessions: {}, attention: [], projects: [] });
    await render(<SafeAreaProvider initialMetrics={frame}><TabBar /></SafeAreaProvider>);
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByTestId('tab-inbox')).toBeTruthy();
    expect(screen.getByTestId('tab-projects')).toBeTruthy();
  });

  it('with the labs off, Inbox v1 and Chat v1 still render', async () => {
    const s = { id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1 } as unknown as Session;
    const msg = { id: '1', sessionId: 's', role: 'user', parts: [{ type: 'text', text: 'hello' }], ts: 1 } as Message;
    useApp.setState({ conn: 'online', hosts: [], v2: false, labs: null, sessions: { s }, projects: [], attention: [], snoozes: [], homeLoaded: true,
      chats: { s: { messages: [msg], pending: [], streaming: {}, loaded: true } } });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxScreen /></SafeAreaProvider>);
    expect(screen.getByTestId('chat-s')).toBeTruthy();
    await cleanup();
    const conn = { call: jest.fn(async (m: string) => (m === 'session.messages' ? { messages: [msg], pendingPermissions: [] } : {})) } as unknown as Connection;
    await render(<SafeAreaProvider initialMetrics={frame}><ChatScreen id="s" conn={conn} /></SafeAreaProvider>);
    expect(screen.getByTestId('send')).toBeTruthy();
    expect(screen.queryByTestId('chip-model')).toBeNull();
  });
});
