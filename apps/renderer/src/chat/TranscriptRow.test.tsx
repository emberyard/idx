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

  it('a streaming reply re-parses only its last (growing) block; finished blocks are not re-rendered', async () => {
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
    // the turn ends: the whole reply is parsed once as one answer. The answer's fold view is loaded by the test setup before this file's mock, so
    // it is read from the page.
    renders.length = 0;
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } })); });
    expect(await screen.findByRole('heading', { name: 'Plan' })).toBeInTheDocument();
    expect(document.querySelector('[data-answer]')).toHaveTextContent('Step two is running');
    expect(document.querySelector('[data-streaming]')).toBeNull();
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

  it('IDX-1155: the person\'s own message is the right-aligned user-message bubble; the reply is not', () => {
    renderWithIdx(<Transcript sessionId="s1" />, {
      state: {
        activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
        messages: { s1: [
          makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('please rename the file')], ts: 1 }),
          makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Renamed it.')], ts: 2 }),
        ] },
        messagesLoad: { s1: { status: 'ready', error: null } },
      },
    });
    const mine = screen.getByTestId('user-message');
    expect(mine).toHaveTextContent('please rename the file');
    expect(mine.parentElement!.parentElement).toHaveClass('justify-end'); // pushed to the right edge
    expect(screen.getAllByTestId('user-message')).toHaveLength(1); // the reply has no bubble
    expect(screen.getByText('Renamed it.').closest('[data-testid=user-message]')).toBeNull();
  });

  it('ticket 326: a user bubble sizes to its text: the 70% cap is on the column, not on a bubble inside a shrink-to-fit parent; the Rewind button takes no room', () => {
    renderWithIdx(<Transcript sessionId="s1" />, {
      state: {
        activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
        messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('wtf man ?')], ts: 1 })] }, messagesLoad: { s1: { status: 'ready', error: null } },
      },
    });
    const bubble = document.querySelector('[data-user-row] [data-bubble]')!;
    expect(bubble).toHaveClass('max-w-full');
    expect(bubble).not.toHaveClass('max-w-bubble-max');
    expect(bubble).toHaveClass('text-pretty');
    expect(bubble.parentElement).toHaveClass('max-w-bubble-max');
    expect(bubble.parentElement!.parentElement).toHaveAttribute('data-user-row');
    expect(screen.getByTestId('prompt-menu').closest('[data-prompt-actions]')).toHaveClass('absolute');
    expect(bubble).toContainElement(screen.getByTestId('prompt-menu'));
  });
});
