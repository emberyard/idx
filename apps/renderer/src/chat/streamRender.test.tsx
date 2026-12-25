import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { applySessionEvent } from '../store/reduce';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';

const { workRenders, sentRenders } = vi.hoisted(() => ({
  workRenders: [] as string[],
  sentRenders: [] as string[],
}));

vi.mock('./WorkRow', async () => {
  const { useFollow } = await import('./follow');
  return {
    WorkRow: ({ item }: { item: { id: string } }) => {
      useFollow();
      workRenders.push(item.id);
      return <div data-work-id={item.id} />;
    },
    Entry: () => null,
  };
});

vi.mock('./SentText', () => ({
  SentText: ({ text }: { text: string }) => {
    sentRenders.push(text);
    return <span>{text}</span>;
  },
}));

// Passthrough only: the streaming row still paints, and this file does not count markdown renders.
vi.mock('./LazyMarkdown', () => ({
  LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p>,
}));

const { Transcript } = await import('./Transcript');

const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
const result = (id: string, output: string) => ({ type: 'tool_result' as const, id, output, isError: false });

describe('stream render hold', () => {
  it('a text delta does not re-render settled or live work rows, or queued and settled text', () => {
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [use('t1', 'Bash', { command: 'ls' }), result('t1', 'ok'), textPart('done')] }),
      makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('second')], ts: 3 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', ts: 4, parts: [use('t2', 'Bash', { command: 'ls' }), result('t2', 'ok'), use('t3', 'Bash', { command: 'pwd' }), result('t3', 'ok'), textPart('Hel')] }),
      makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('later please')], ts: 5, queued: true }),
    ];
    usePrefs.getState().update({ detailLevel: 'everything' }); // ticket 1877: a closed turn draws no rows, so the turns are open here
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: {
        activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
        messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } },
      },
    });
    expect(screen.getByText('Hel')).toBeInTheDocument();
    const firstWork = [...workRenders];
    expect(firstWork).toEqual(expect.arrayContaining(['work-a1', 'work-a2']));
    workRenders.length = 0;
    sentRenders.length = 0;
    act(() => { store.setState(applySessionEvent(store.getState(), { sessionId: 's1', type: 'delta', messageId: 'a2', kind: 'text', text: 'lo' })); });
    expect(screen.getByText('Hello')).toBeInTheDocument();
    expect(workRenders).not.toEqual(expect.arrayContaining(['work-a1']));
    expect(workRenders).not.toEqual(expect.arrayContaining(['work-a2']));
    expect(sentRenders).not.toContain('later please');
    expect(sentRenders).not.toContain('first');
    expect(sentRenders).not.toContain('done');

    workRenders.length = 0;
    sentRenders.length = 0;
    act(() => {
      const a2 = store.getState().messages.s1!.find((m) => m.id === 'a2')!;
      store.setState(applySessionEvent(store.getState(), {
        sessionId: 's1', type: 'message',
        message: { ...a2, parts: a2.parts.map((p) => (p.type === 'tool_result' && p.id === 't3' ? { ...p, output: 'changed' } : p)) },
      }));
    });
    expect(workRenders).toContain('work-a2');
    expect(workRenders).not.toContain('work-a1');
  });
});
