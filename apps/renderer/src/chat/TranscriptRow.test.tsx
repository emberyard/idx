import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { applySessionEvent } from '../store/reduce';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

const renders: string[] = [];
vi.mock('./LazyMarkdown', () => ({
  LazyMarkdown: ({ text }: { text: string }) => { renders.push(text); return <p>{text}</p>; },
}));
const { Transcript } = await import('./Transcript');

describe('Transcript rows', () => {
  it('a streaming delta re-renders only the live row, not settled history', () => {
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('old answer')], ts: 2 }),
      makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('second')], ts: 3 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Str')], ts: 4 }),
    ];
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: {
        activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
        messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } },
      },
    });
    expect(screen.getByText('old answer')).toBeInTheDocument();
    renders.length = 0;
    act(() => { store.setState(applySessionEvent(store.getState(), { sessionId: 's1', type: 'delta', messageId: 'a2', kind: 'text', text: 'eaming' })); });
    expect(screen.getByText('Streaming')).toBeInTheDocument();
    expect(renders).toEqual(['Streaming']);
  });

  it('a streaming reply re-parses only its last (growing) block; finished blocks are not re-rendered', () => {
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('# Plan\n\nStep one is done.\n\nStep tw')], ts: 2 }),
    ];
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: {
        activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
        messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } },
      },
    });
    expect(renders).toContain('# Plan');
    renders.length = 0;
    for (const t of ['o is', ' running']) {
      act(() => { store.setState(applySessionEvent(store.getState(), { sessionId: 's1', type: 'delta', messageId: 'a1', kind: 'text', text: t })); });
    }
    expect(renders).toEqual(['Step two is', 'Step two is running']);
    // the turn ends: one full parse of the whole reply
    renders.length = 0;
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } })); });
    expect(renders).toEqual(['# Plan\n\nStep one is done.\n\nStep two is running']);
  });

  it('settled rows do not re-render on the clock tick', () => {
    vi.useFakeTimers();
    try {
      const messages = [
        makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('q')], ts: 1 }),
        makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('answer')], ts: 2 }),
      ];
      renderWithIdx(<Transcript sessionId="s1" />, {
        state: {
          activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
          messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } },
        },
      });
      renders.length = 0;
      act(() => { vi.advanceTimersByTime(5000); });
      expect(renders).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
});
