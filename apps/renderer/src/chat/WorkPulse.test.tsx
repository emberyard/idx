import { describe, expect, it, vi } from 'vitest';
import type { Message, Part, SessionStatus } from '../host/rpc';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('./LazyMarkdown', () => ({ LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
const { Transcript } = await import('./Transcript');

const tool = (id: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
const done = (id: string, ts: number): Message => makeMessage({ id: `tool:${id}`, sessionId: 's1', role: 'tool', parts: [{ type: 'tool_result', id, output: 'ok', isError: false }], ts });
/** Three turns, each with a tool call; the last one never got its result (cut off mid-turn). */
const turns: Message[] = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('one')], ts: 1 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [tool('t1')], ts: 2 }),
  done('t1', 2),
  makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('two')], ts: 3 }),
  makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [tool('t2')], ts: 4 }),
  done('t2', 4),
  makeMessage({ id: 'u3', sessionId: 's1', role: 'user', parts: [textPart('three')], ts: 5 }),
  makeMessage({ id: 'a3', sessionId: 's1', role: 'assistant', parts: [tool('t3')], ts: 6 }),
];
/** IDX-942: what moves or says "live" in the transcript for a status: pulsing elements and work rows marked live. */
function marks(status: SessionStatus): { pulses: number; live: number; spinners: number } {
  const { container, unmount } = renderWithIdx(<Transcript sessionId="s1" />, {
    state: {
      activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
      messages: { s1: turns }, messagesLoad: { s1: { status: 'ready', error: null } },
    },
  });
  const out = {
    pulses: container.querySelectorAll('.animate-pulse-status').length,
    live: container.querySelectorAll('[data-work-label][data-live]').length,
    // The thread's moving mark is the live status line or the running step itself (the app shows one of them: the line steps aside while
    // the steps are open; jsdom has no fold scope, so both render here). Nothing else in the thread turns.
    spinners: [...container.querySelectorAll('[data-loader-mark=moving]')].filter((e) => !e.closest('[data-testid="live-status"], [data-tool-step][data-status=running]')).length,
  };
  unmount();
  return out;
}

describe('working marks in the thread (IDX-942)', () => {
  it('a turn that only streams its answer has no bare "Working" row above it (the live line says it once)', () => {
    const msgs: Message[] = [
      makeMessage({ id: 'u9', sessionId: 's1', role: 'user', parts: [textPart('hi')], ts: 1 }),
      makeMessage({ id: 'a9', sessionId: 's1', role: 'assistant', parts: [textPart('Writing the answer now')], ts: 2 }),
    ];
    const { container, unmount } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: msgs }, messagesLoad: { s1: { status: 'ready', error: null } } },
    });
    expect(container.querySelector('[data-work-label]')).toBeNull();
    unmount();
  });

  it('a finished, stopped or failed chat with an unfinished work row shows nothing live and nothing moving', () => {
    for (const st of ['idle', 'done', 'error'] as const) expect(marks(st)).toEqual({ pulses: 0, live: 0, spinners: 0 });
  });
  it('while a turn runs only the current (last) turn is live, and its label does not pulse', () => {
    expect(marks('working')).toEqual({ pulses: 0, live: 1, spinners: 0 });
  });
});
