import type * as React from 'react';
import { describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Attention, Project, Session } from '@idx/protocol/schemas';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { ATTENTION_STATE, SEND_LATENCY } from '@idx/protocol/config';
import type { Connection } from '@idx/phone-core';
import { WorkScreen as InboxScreen } from '../src/screens/Work';
import { ProjectScreen } from '../src/screens/Chats';
import { NewChatScreen } from '../src/screens/NewChat';
import { useApp } from '../src/store';

/* IDX-1529: iPhone app fixes from the phone parity audit. */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: Date.now() - 1000, ...over } as unknown as Session);
const project = { id: 'p', name: 'App', path: '/x', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;

describe('Inbox (IDX-1529)', () => {
  it('"N more" shows every result to review', async () => {
    const n = PHONE_WORK.rows.review + 4;
    const sessions = Object.fromEntries(Array.from({ length: n }, (_, i) => [`d${i}`, session(`d${i}`, { lastEventAt: Date.now() - 1000 - i })]));
    const attention = Object.keys(sessions).map((sessionId) => ({ sessionId, projectId: 'p', kind: 'done', since: 1 }) as unknown as Attention);
    useApp.setState({ conn: 'online', hosts: [], sessions, attention, snoozes: [], projects: [project], homeLoaded: true });
    await render(wrap(<InboxScreen />));
    expect(screen.getAllByTestId(/^review-d\d+$/)).toHaveLength(PHONE_WORK.rows.review);
    await act(async () => { await fireEvent.press(screen.getByTestId('work-more-review')); });
    expect(screen.getAllByTestId(/^review-d\d+$/)).toHaveLength(n);
  });

  it('the failure words are the copy rows for Later and Archive, never "Could not allow that"', () => {
    expect(PHONE_V2.copy.laterFailed).not.toBe(PHONE_V2.copy.approveFailed);
    expect(PHONE_V2.copy.archiveFailed).not.toBe(PHONE_V2.copy.approveFailed);
  });
});

describe('Project page (IDX-1529)', () => {
  it('"Needs you" is the attention list, not a bare needs_you status', async () => {
    useApp.setState({
      conn: 'online', projects: [project], cards: {},
      sessions: { a: session('a', { status: 'needs_you' }), b: session('b') },
      attention: [{ sessionId: 'b', projectId: 'p', kind: 'permission', since: 1 } as unknown as Attention],
    });
    await render(wrap(<ProjectScreen projectId="p" />));
    const word = ATTENTION_STATE.states.needs_you.word;
    expect(screen.getByTestId('chat-b')).toHaveTextContent(word, { exact: false });
    expect(screen.getByTestId('chat-a')).not.toHaveTextContent(word, { exact: false });
  });
});

describe('New chat (IDX-1529)', () => {
  it('a message too long for the phone is said before any chat is made', async () => {
    const call = jest.fn(async (m: string, _p?: unknown) => (m === 'account.models' ? { models: [] } : {}));
    useApp.setState({ conn: 'online', projects: [project], sessions: {}, profiles: [{ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude' } as never] });
    await render(wrap(<NewChatScreen conn={{ call } as unknown as Connection} projectId="p" autoFocus={false} />));
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'a'.repeat(SEND_LATENCY.phoneMaxChars + 1)); });
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    expect(await screen.findByText(SEND_LATENCY.copy.phoneTooLong(SEND_LATENCY.phoneMaxChars), { exact: false })).toBeTruthy();
    expect(call.mock.calls.map((c) => c[0])).not.toContain('session.create');
  });
});
