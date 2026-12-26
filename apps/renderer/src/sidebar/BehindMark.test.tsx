import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_WORK } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import type { TaskPart } from '../chat/timeline';
import { backgroundCount } from '../chat/backgroundCount';
import { SessionRow } from './SessionRow';
import { BehindMark } from './BehindMark';

const NOW = Date.now();
const task = (o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 'a', toolUseId: undefined, taskType: 'local_bash', description: 'npm run dev', status: 'running', background: true, startedAt: NOW - 65_000, ...o });
const taskMsg = (t: TaskPart, ts: number) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts });
const user = makeMessage({ id: 'u1', role: 'user' as const, ts: 10, parts: [{ type: 'text', text: 'go' }] as never });
const messages = [
  taskMsg(task({ taskId: 'old', taskType: 'local_agent', status: 'completed', description: 'Earlier helper', startedAt: 1, endedAt: 5 }), 1),
  user,
  taskMsg(task({ taskId: 'a', purpose: 'Dev server' }), 11),
  taskMsg(task({ taskId: 'b', taskType: 'local_agent', description: 'Chat data census', startedAt: NOW - 30_000 }), 12),
  taskMsg(task({ taskId: 'c', taskType: 'local_agent', status: 'completed', description: 'Nightly build', endedAt: NOW - 1000 }), 13),
];
const session = makeSession({ id: 's1', projectId: 'p1', status: 'idle', title: 'Main chat' } as never);
const state = { activeProjectId: 'p1', projects: {}, profiles: [], sessions: { s1: session }, messages: { s1: messages } };

describe('the work behind a chat is one count on its sidebar row', () => {
  it('the one count: running rows, and what finished since the person last wrote', () => {
    const c = backgroundCount(messages, false, []);
    expect(c.running).toBe(2);
    expect(c.finishedNames).toEqual(['Nightly build']);
  });

  it('a quiet count with the names in its accessible name; no nested row under the chat', () => {
    renderWithIdx(<SessionRow session={session} active={false} now={NOW} onSelect={() => undefined} />, { state: state as never });
    const mark = screen.getByRole('img', { name: /2 running behind this chat/ });
    expect(mark).toHaveAttribute('data-behind-mark', '2');
    expect(mark.getAttribute('aria-label')).toBe(BACKGROUND_WORK.rowTip(['Dev server', 'Chat data census'], ['Nightly build']));
    expect(document.querySelector('[data-sub-tree]')).toBeNull();
    // ticket 2053: it stands at the right of the row, beside the time (not a state word).
    expect(mark.closest('[data-row-meta]')).not.toBeNull();
    expect(document.querySelector('[data-row-mark-kind]')).toBeNull();
  });

  it('nothing running: no mark', () => {
    renderWithIdx(<BehindMark sessionId="s1" />, { state: { ...state, messages: { s1: [user] } } as never });
    expect(document.querySelector('[data-behind-mark]')).toBeNull();
  });
  it('sits at the right of the row, outside the hover actions; tight gap (owner 17 Dec: the count was clipped to two dots) · no left padding, tight gap (owner 17 Dec: the count was clipped to two dots)', () => {
    renderWithIdx(<SessionRow session={session} active={false} now={NOW} onSelect={() => undefined} />, { state: state as never });
    const mark = document.querySelector('[data-behind-mark]')!;
    expect(mark.className).not.toMatch(/\bpl-\d/);
    expect(mark.className).toMatch(/\bgap-0\.5\b/);
    expect(mark.closest('[data-row-meta]')).not.toBeNull();
  });
});
