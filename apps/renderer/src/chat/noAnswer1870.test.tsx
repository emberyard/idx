import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NO_ANSWER } from '#config';
import type { Message } from '../host/rpc';
import { createSessionEventQueue } from '../store/eventQueue';
import { loadMessages } from '../store/hydrate';
import { applySessionEvents } from '../store/reduce';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NoAnswerCard } from './NoAnswerCard';

/** ticket 1870: a window reloaded while a command runs shows the running step and no "No answer yet" card; Retry never kills a step silently. */
const old = Date.now() - NO_ANSWER.silentMs * 3;
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: old, parts: [textPart('run it')] });
const step: Message = { ...makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: old + 10, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 600' } }] }), partial: true };
const state = (messages: Message[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: messages },
});

describe('ticket 1870 reload mid-command', () => {
  it('the loaded page with the step shows no card', async () => {
    const { store, client } = renderWithIdx(<NoAnswerCard sessionId="s1" />, { state: state([]) });
    client.handlers['session.messages'] = () => ({ messages: [prompt, step], pendingPermissions: [] });
    await act(() => loadMessages(client, store, 's1'));
    expect(store.getState().messages['s1']!.map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(screen.queryByTestId('no-answer')).toBeNull();
  });

  it('Retry asks first when the Mac says a step is running, and stops only on yes', async () => {
    const { user, client } = renderWithIdx(<NoAnswerCard sessionId="s1" />, { state: state([prompt]) });
    client.handlers['session.messages'] = () => ({ messages: [prompt, step], pendingPermissions: [] });
    await user.click(screen.getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(screen.getByRole('group', { name: NO_ANSWER.copy.confirmStop })).toBeTruthy());
    expect(client.calls.some((c) => c.method === 'session.takeQueued')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.takeQueued')).toBe(true));
  });

  it('a delta held for the next frame is applied before a page that already holds it, so it is not added twice', async () => {
    const store = createIdxStore('w1');
    const client = createFakeHost();
    const queue = createSessionEventQueue((batch) => store.setState(applySessionEvents(store.getState(), batch)), { frame: () => () => undefined, fallback: () => () => undefined });
    queue.push({ type: 'delta', sessionId: 's1', messageId: 'a1', kind: 'text', text: 'lo' });
    client.handlers['session.messages'] = () => ({ messages: [{ ...step, parts: [textPart('Hello')] }], pendingPermissions: [] });
    await loadMessages(client, store, 's1');
    queue.flush(); // the next frame
    expect(store.getState().messages['s1']![0]!.parts).toEqual([textPart('Hello')]);
    queue.dispose();
  });
});
