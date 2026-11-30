import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_CALM, BACKGROUND_WORK } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { BackgroundBoth } from '../test/BackgroundBoth';
import { plainJobName, tailNotes } from './backgroundCount';
import { buildTimeline, type TaskPart } from './timeline';
import { AgentsBlock } from '../agentruns/AgentsBlock';
import { agentItemsOf } from '../details/useChatItems';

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
    const { user: u } = renderWithIdx(<BackgroundBoth notes={notes} />, { state: state as never });
    const block = screen.getByTestId('bgboth');
    expect(block.querySelector('[data-bg-summary]')).toHaveTextContent(/^1 running · 2 finished · oldest /);
    expect(block.querySelector('[data-bg-region] [data-bg-job="a"]')).toHaveTextContent('Live check: All chats');
    // IDX-1552: what finished is one folded row in the Details list, newest first once opened.
    const done = block.querySelector('[data-bg-finished]') as HTMLElement;
    expect(done).toHaveTextContent('2 finished');
    await u.click(within(done).getByRole('button', { name: '2 finished' }));
    expect([...done.querySelectorAll('[data-bg-name]')].map((e) => e.textContent)).toEqual(['Nightly build and stage', 'Chat data census']);
    const fold = within(block.querySelector('[data-bg-notes]') as HTMLElement).getByRole('button', { name: BACKGROUND_CALM.notesFold(1) });
    expect(block).not.toHaveTextContent('python3 census.py');
    await u.click(fold);
    expect(block).toHaveTextContent('python3 census.py');
  });

  it('a raw command line as a name reads as its program; a plain name stays', () => {
    expect(plainJobName("mdfind -onlyin ~ 'kMDItemContentType == \"public.folder\"' | head -50")).toBe('mdfind command');
    expect(plainJobName('Live check: All chats')).toBe('Live check: All chats');
  });

  it('a running helper whose call is in the thread is listed once (in its reply\'s block) and only counted in Background work', () => {
    const call = makeMessage({ id: 'm-ag', role: 'assistant' as const, ts: 2, parts: [{ type: 'tool_use', id: 'toolu_AG', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'IDX-1506 chat library plan', prompt: 'p' } }] as never });
    const helper = taskMsg(task({ taskId: 'h', toolUseId: 'toolu_AG', taskType: 'local_agent', description: 'IDX-1506 chat library plan' }), 7);
    const shell = taskMsg(task({ taskId: 'sh', purpose: 'Remote gate' }), 8);
    renderWithIdx(<BackgroundBoth />, { state: { ...state, messages: { s1: [user, call, helper, shell] } } as never });
    const block = screen.getByTestId('bgboth');
    expect(block.querySelector('[data-bg-summary]')).toHaveTextContent(/^2 running/);
    expect(block.querySelector('[data-bg-job="h"]')).toBeNull();
    expect(block.querySelector('[data-bg-job="sh"]')).not.toBeNull();
  });

  it('a finished helper in the reply\'s block shows its result line without a click', () => {
    const call = makeMessage({ id: 'm-ag', role: 'assistant' as const, ts: 2, parts: [{ type: 'tool_use', id: 'toolu_D', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'IDX-1502 app bugs from suites', prompt: 'p' } }] as never });
    const done = taskMsg(task({ taskId: 'd', toolUseId: 'toolu_D', taskType: 'local_agent', status: 'completed', description: 'IDX-1502 app bugs from suites', endedAt: NOW - 1000, summary: 'Six app bugs from the suites: fixed' }), 3);
    const result = makeMessage({ id: 'r-d', role: 'tool' as const, ts: 4, parts: [{ type: 'tool_result', id: 'toolu_D', output: 'Six app bugs from the suites: fixed', isError: false }] as never });
    const msgs = [user, call, done, result];
    const items = agentItemsOf(buildTimeline(msgs, false));
    renderWithIdx(<AgentsBlock items={items} sessionId="s1" />, { state: { ...state, messages: { s1: msgs } } as never });
    expect(document.querySelector('[data-run-line]')).toHaveTextContent('Six app bugs from the suites: fixed');
  });

  it('a row\'s Open in Details and View log take the place of its time (the kit slot): the row never grows on hover, and they stay focusable', () => {
    const out = makeMessage({ id: 'r', role: 'user' as const, ts: 9, parts: [{ type: 'tool_result', id: 'toolu_L', output: 'Output is being written to: /tmp/l.output', isError: false }] as never });
    const job = taskMsg(task({ taskId: 'l', toolUseId: 'toolu_L', purpose: 'Live check: Limits' }), 8);
    renderWithIdx(<BackgroundBoth />, { state: { ...state, messages: { s1: [user, job, out] } } as never });
    const row = screen.getByTestId('bgboth').querySelector('[data-bg-job="l"]') as HTMLElement;
    expect(row).toHaveAttribute('data-reveal-group');
    const slot = row.querySelector('[data-reveal-slot]') as HTMLElement;
    expect(slot.querySelector('[data-reveal-rest] [data-bg-meta]')).not.toBeNull();
    const log = within(slot.querySelector('[data-reveal]') as HTMLElement).getByRole('button', { name: BACKGROUND_WORK.viewLog });
    log.focus();
    expect(log).toHaveFocus();
    expect(row.innerHTML).not.toMatch(/group-hover|hidden /);
  });
});

