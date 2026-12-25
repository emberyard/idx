import { act, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { applySessionEvent } from '../store/reduce';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from './SessionHeader';

const measured = (calls: { method: string }[]): number => calls.filter((c) => c.method === 'session.measured').length;

describe('session.measured', () => {
  it('does not refetch while the turn streams or adds messages, and does when a turn finishes', async () => {
    const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1', status: 'working' });
    const state = {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
      projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
      sessions: { s1 },
      messages: { s1: [
        makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')], ts: 1 }),
        makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hel')], ts: 2 }),
      ] },
    };
    const { store, client } = renderWithIdx(<SessionHeader />, { state });
    await waitFor(() => expect(measured(client.calls)).toBeGreaterThan(0));
    const before = measured(client.calls);
    act(() => { store.setState(applySessionEvent(store.getState(), { sessionId: 's1', type: 'delta', messageId: 'a1', kind: 'text', text: 'lo' })); });
    await act(async () => { await Promise.resolve(); });
    expect(measured(client.calls)).toBe(before);
    act(() => {
      store.setState(applySessionEvent(store.getState(), {
        sessionId: 's1', type: 'message',
        message: makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('next')], ts: 3 }),
      }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(measured(client.calls)).toBe(before); // ticket 1900: once per finished turn, not once per row
    act(() => {
      store.setState(applySessionEvent(store.getState(), {
        sessionId: 's1', type: 'message',
        message: makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 1000, toolCount: 0 }] as never, ts: 4 }),
      }));
    });
    await waitFor(() => expect(measured(client.calls)).toBe(before + 1));
  });
});
