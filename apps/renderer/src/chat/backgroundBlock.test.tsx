import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_WORK } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { BackgroundWork } from './BackgroundWork';
import { plainJobName, tailNotes } from './backgroundCount';
import { buildTimeline, type TaskPart } from './timeline';

/*
 * Under a reply, everything behind the chat is ONE Background work block: the running rows, one line naming what finished, and the notes from
 * background commands (a helper's own command in Run without asking, a job that ended) folded inside it, never loose in the thread.
 */
const NOW = Date.now();
const task = (o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 'a', toolUseId: undefined, taskType: 'local_bash', description: 'npm run dev', status: 'running', background: true, startedAt: NOW - 65_000, ...o });
const user = makeMessage({ id: 'u1', role: 'user' as const, ts: 1, parts: [{ type: 'text', text: 'go' }] as never });
const answer = makeMessage({ id: 'a1', role: 'assistant' as const, ts: 2, parts: [{ type: 'text', text: 'Two helpers are still working.' }] as never });
const ended = makeMessage({ id: 'n1', role: 'system' as const, ts: 3, parts: [{ type: 'notice', kind: 'task_done', title: 'Background job ended: python3 census.py' }] as never });
const taskMsg = (t: TaskPart, ts: number) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts });
const messages = [
  user, answer, ended,
  taskMsg(task({ taskId: 'a', purpose: 'Live check: All chats' }), 4),
  taskMsg(task({ taskId: 'b', taskType: 'local_agent', status: 'completed', description: 'Chat data census', endedAt: NOW - 1000 }), 5),
  taskMsg(task({ taskId: 'c', taskType: 'local_agent', status: 'completed', description: 'Nightly build and stage', endedAt: NOW - 1000 }), 6),
];
const state = { activeProjectId: 'p1', projects: {}, profiles: [], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messages: { s1: messages } };

describe('one Background work block under a reply', () => {
  it('the notes under the last answer that are about background work leave the thread (none while the chat works)', () => {
    const items = buildTimeline(messages, false);
    const notes = tailNotes(items, false);
    expect(notes.map((n) => n.part.title)).toEqual(['Background job ended: python3 census.py']);
    expect(tailNotes(items, true)).toEqual([]);
  });

  it('one header with the one count and the notes, running rows, one line naming what finished, the notes folded inside', async () => {
    const notes = tailNotes(buildTimeline(messages, false), false);
    const { user: u } = renderWithIdx(<BackgroundWork sessionId="s1" notes={notes} />, { state: state as never });
    const block = screen.getByTestId('background-work');
    expect(block.querySelector('[data-bg-summary]')).toHaveTextContent('Background work · 1 running · 2 finished · 1 note');
    expect(block.querySelector('[data-bg-job="a"]')).toHaveTextContent('Live check: All chats');
    expect(block.querySelector('[data-bg-finished]')).toHaveTextContent('2 finished: Nightly build and stage, Chat data census'); // newest first
    const fold = within(block.querySelector('[data-bg-notes]') as HTMLElement).getByRole('button', { name: BACKGROUND_WORK.notesFold(1) });
    expect(block).not.toHaveTextContent('python3 census.py');
    await u.click(fold);
    expect(block).toHaveTextContent('python3 census.py');
  });

  it('a raw command line as a name reads as its program; a plain name stays', () => {
    expect(plainJobName("mdfind -onlyin ~ 'kMDItemContentType == \"public.folder\"' | head -50")).toBe('mdfind command');
    expect(plainJobName('Live check: All chats')).toBe('Live check: All chats');
  });
});
