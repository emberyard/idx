import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SENDING } from '#config';
import { Transcript } from '../chat/Transcript';
import { queueKey, queueFromKey } from '../chat/queueOrder';
import { queuedCount } from '../composer/stopState';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

/** ticket 1878: a message the agent never read stays in the chat, paused, with its actions; the box is left alone. */
const paused = (id: string, text: string, ts: number) => makeMessage({
  id, sessionId: 's1', role: 'user', parts: [textPart(text)], ts, queued: true, clientId: `00000000-0000-4000-8000-0000000000${ts}`,
  paused: { reason: SENDING.returned.stopped },
});
const later = makeMessage({ id: 'later', sessionId: 's1', role: 'assistant', parts: [textPart('answered something else')], ts: 30 });
const state = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  messages: { s1: [paused('one', 'first words', 10), paused('two', 'second words', 20), later] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
};
const open = () => {
  const host = createFakeHost();
  return { host, ...renderWithIdx(<Transcript sessionId="s1" />, { state, client: host }) };
};
const sent = (host: ReturnType<typeof createFakeHost>) => host.calls.filter((c) => c.method === 'session.send').map((c) => c.params);

describe('a paused message', () => {
  it('shows where it was sent, is not counted as waiting in line, and sends nothing by itself', () => {
    const { host } = open();
    const rows = screen.getAllByTestId('paused-message');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('first words'), expect.stringContaining('second words')]);
    expect(rows[1]!.compareDocumentPosition(screen.getByText('answered something else')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(queuedCount(state.messages.s1)).toBe(0);
    expect(queueFromKey(queueKey(state.messages.s1))).toEqual([]);
    expect(screen.getAllByTestId('paused-resume-all')).toHaveLength(1);
    expect(sent(host)).toEqual([]);
  });

  it('Resume sends that one with its own id', async () => {
    const { host, user } = open();
    await user.click(screen.getAllByTestId('paused-resume')[0]!);
    expect(sent(host)).toEqual([expect.objectContaining({ text: 'first words', clientId: state.messages.s1[0]!.clientId, resume: true })]);
  });

  it('Resume all sends each, oldest first, and stops at the first that does not go', async () => {
    const { host, user } = open();
    await user.click(screen.getByTestId('paused-resume-all'));
    await waitFor(() => expect(sent(host).map((p) => (p as { text: string }).text)).toEqual(['first words', 'second words']));
    host.calls.length = 0;
    host.handlers['session.send'] = () => { throw new Error('no'); };
    await user.click(screen.getByTestId('paused-resume-all'));
    await waitFor(() => expect(sent(host)).toHaveLength(1));
  });

  it('Edit moves the words to the box only when pressed; Remove takes the row out', async () => {
    const { host, user, store } = open();
    expect(store.getState().composerPut).toBeNull();
    await user.click(screen.getAllByTestId('paused-edit')[0]!);
    await waitFor(() => expect(store.getState().composerPut).toMatchObject({ key: 's1', text: 'first words' }));
    await act(async () => { await user.click(screen.getByTestId('paused-remove')); });
    expect(host.calls.filter((c) => c.method === 'session.cancelQueued').map((c) => (c.params as { messageId: string }).messageId)).toEqual(['one', 'two']);
    expect(screen.queryAllByTestId('paused-message')).toHaveLength(0);
  });
});
