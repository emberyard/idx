import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Session, SessionSearchHit } from '@idx/protocol/schemas';
import { chatHits, MessageHits } from '../src/screens/MessageHits';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const hit = (over: Partial<SessionSearchHit>): SessionSearchHit =>
  ({ sessionId: 'a', projectId: 'p', messageId: 'm', role: 'assistant', ts: 1, snippet: 'we chose rye', matchStart: 0, matchLength: 3, matches: [], cli: 'claude', ...over } as SessionSearchHit);

describe('IDX-1817 N11: Inbox message-text search', () => {
  afterEach(async () => { await cleanup(); jest.useRealTimers(); });

  it('keeps one hit per chat and kind, archived, file and memory hits included; chats started outside are dropped', () => {
    const out = chatHits([hit({}), hit({ messageId: 'm2' }), hit({ sessionId: 'b', outside: { cli: 'claude', nativeId: 'x', title: 't' } as never }), hit({ sessionId: 'c', source: 'memory' }), hit({ sessionId: 'd', past: { id: 'd', seq: 1 } })]);
    expect(out.map((h) => h.sessionId)).toEqual(['a', 'c', 'd']);
  });

  it('asks the Mac with session.search after the pause and lists the chat with its snippet; a short query asks nothing', async () => {
    jest.useFakeTimers();
    const calls: string[] = [];
    const conn = { call: jest.fn(async (m: string) => { calls.push(m); return m === 'session.search' ? [hit({})] : { state: 'ready' }; }) } as unknown as Connection;
    useApp.setState({ conn: 'online', sessions: { a: { id: 'a', projectId: 'p', kind: 'claude', title: 'Crop plan' } as unknown as Session } });
    const view = await render(<SafeAreaProvider initialMetrics={frame}><MessageHits conn={conn} query="r" /></SafeAreaProvider>);
    expect(screen.queryByTestId('message-hits')).toBeNull();
    await view.rerender(<SafeAreaProvider initialMetrics={frame}><MessageHits conn={conn} query="rye" /></SafeAreaProvider>);
    expect(calls).toEqual([]);
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.search.debounceMs + 5); });
    expect(calls).toContain('session.search');
    expect(await screen.findByTestId('hit-a')).toHaveTextContent('we chose rye', { exact: false });
    expect(screen.getByTestId('hit-a')).toHaveTextContent('Crop plan', { exact: false });
  });

  it('says so when the Mac index is off or the call fails', async () => {
    jest.useFakeTimers();
    const conn = { call: jest.fn(async (m: string) => (m === 'session.search' ? [] : { state: 'off' })) } as unknown as Connection;
    useApp.setState({ conn: 'online', sessions: {} });
    await render(<SafeAreaProvider initialMetrics={frame}><MessageHits conn={conn} query="rye" /></SafeAreaProvider>);
    await act(async () => { jest.advanceTimersByTime(PHONE_V2.search.debounceMs + 5); });
    expect(await screen.findByTestId('message-hits-note')).toHaveTextContent(PHONE_V2.copy.search.indexOff);
  });
});
