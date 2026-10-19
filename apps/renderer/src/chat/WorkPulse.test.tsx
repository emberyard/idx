import { describe, expect, it, vi } from 'vitest';
import type { Message, Part, SessionStatus } from '../host/rpc';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('./LazyMarkdown', () => ({ LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
const { Transcript } = await import('./Transcript');

const tool = (id: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
/** Three turns, each with a tool call; the last one never got its result (cut off mid-turn). */
const turns: Message[] = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('one')], ts: 1 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [tool('t1')], ts: 2 }),
  makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('two')], ts: 3 }),
  makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [tool('t2')], ts: 4 }),
  makeMessage({ id: 'u3', sessionId: 's1', role: 'user', parts: [textPart('three')], ts: 5 }),
  makeMessage({ id: 'a3', sessionId: 's1', role: 'assistant', parts: [tool('t3')], ts: 6 }),
];
function pulses(status: SessionStatus): number {
  const { container, unmount } = renderWithIdx(<Transcript sessionId="s1" />, {
    state: {
      activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
      messages: { s1: turns }, messagesLoad: { s1: { status: 'ready', error: null } },
    },
  });
  // ticket 347: the live status line's own dot is the connection heartbeat, not a turn's pulse.
  const n = [...container.querySelectorAll('.animate-pulse-status')].filter((e) => !e.closest('[data-testid="live-status"]')).length;
  unmount();
  return n;
}

describe('working pulse', () => {
  it('a resumed (idle) session with an unfinished work row does not pulse', () => {
    expect(pulses('idle')).toBe(0);
    expect(pulses('done')).toBe(0);
    expect(pulses('error')).toBe(0);
  });
  it('while a turn runs only the current (last) turn pulses, never older ones', () => {
    expect(pulses('working')).toBe(1);
  });
});
