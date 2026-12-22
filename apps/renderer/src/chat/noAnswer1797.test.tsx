import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NO_ANSWER } from '#config';
import type { Message } from '../host/rpc';
import { upsertMessage } from '../store/reduce';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NoAnswerCard } from './NoAnswerCard';
import { noAnswerOf } from './noAnswer';
import { queueOf } from './queueOrder';

/**
 * Ticket 1797 (owner, 16 Dec): a working Claude chat with a long cloud-browser step running and 8 links queued under it said "No answer yet.
 * The agent has written nothing since your message." The queued links were never read yet, so they cannot be unanswered. Shape copied from
 * the owner's rows (ids and times shortened): the last delivered message is answered, the agent's open Bash step runs a task for minutes, and
 * the 8 queued links sit after it (the host never stores a queued row; it re-sends it without the flag, with the delivery time, once read).
 */
const T = 1_797_442_259_471; // the last message the agent read
const m = (id: string, role: Message['role'], parts: Message['parts'], ts: number, extra: Partial<Message> = {}): Message => ({ id, sessionId: 's1', role, parts, ts, ...extra } as Message);
const text = (t: string) => [{ type: 'text', text: t } as const];
const task = (status: 'running' | 'completed', background: boolean) => ({ type: 'task', taskId: 'bcwm4pq5j', taskType: 'local_bash', description: 'Sniff portal backend APIs in cloud browser', status, background, startedAt: T + 50_000 } as const);

const delivered = m('d6a', 'user', text('Just for your context, many of them will be business or website things.'), T, { delivered: true });
const thinking = m('msg_a', 'assistant', [{ type: 'thinking', text: 'Working out how to reach the portals.' }], T + 11_000);
const bash = m('msg_b', 'assistant', [{ type: 'tool_use', id: 'toolu_sniff', name: 'Bash', input: { command: 'python3 sniff.py' } }], T + 36_000);
const sniffRunning = m('task:bcwm4pq5j', 'system', [task('running', true)], T + 50_000);
const links = ['BBgVVYBXs6', 'GD4xkyKkm', 'BAxUSVVYHg', 'G1mXEmctT', 'Bsyo9hXUe-', 'D_JB_qgTR', 'BAZrX1Zm4b', 'GFeAk9Gzy'];
const queued = links.map((l, i) => m(`q${i}`, 'user', text(`https://www.instagram.com/share/${l}`), T + 120_000 + i * 20_000, { queued: true, queuedAs: 'next', heldBy: 'cli' } as Partial<Message>));
const sixMinLater = T + 120_000 + 6 * 60_000;

describe('ticket 1797 noAnswerOf: queued messages and running work are not silence', () => {
  it('the owner\'s chat: 8 queued links behind a running step show no line', () => {
    expect(noAnswerOf([delivered, thinking, bash, sniffRunning, ...queued], 'working', sixMinLater)).toBeNull();
  });
  it('a queued message never starts the clock, even with nothing running', () => {
    const answered = m('a1', 'assistant', text('On it.'), T + 5_000);
    expect(noAnswerOf([delivered, answered, ...queued], 'working', sixMinLater)).toBeNull();
  });
  it('a background job, a sub-agent or an open tool step counts as activity', () => {
    const before = m('task:bg', 'system', [{ ...task('running', true), taskId: 'bg', startedAt: T - 60_000 }], T - 60_000);
    const silentPrompt = m('u2', 'user', text('and the profiles?'), T, { delivered: true });
    expect(noAnswerOf([before, silentPrompt], 'working', T + NO_ANSWER.silentMs * 5)).toBeNull();
    const agent = m('task:sa', 'system', [{ ...task('running', false), taskId: 'sa', taskType: 'local_agent', startedAt: T - 60_000 }], T - 60_000);
    expect(noAnswerOf([agent, silentPrompt], 'working', T + NO_ANSWER.silentMs * 5)).toBeNull();
    const openStep = m('msg_c', 'assistant', [{ type: 'tool_use', id: 'toolu_long', name: 'Bash', input: {} }], T - 30_000);
    expect(noAnswerOf([m('u1', 'user', text('go'), T - 40_000), openStep, silentPrompt], 'working', T + NO_ANSWER.silentMs * 5)).toBeNull();
    // Programs the chat started on its own (the card passes them in).
    expect(noAnswerOf([silentPrompt], 'working', T + NO_ANSWER.silentMs * 5, true)).toBeNull();
  });
  it('a delivered message with truly nothing after it and nothing running is still silent after the limit', () => {
    const silentPrompt = m('u2', 'user', text('and the profiles?'), T, { delivered: true });
    const ended = m('task:bg', 'system', [{ ...task('completed', true), taskId: 'bg', startedAt: T - 60_000 }], T - 60_000);
    const closedStep = [m('msg_c', 'assistant', [{ type: 'tool_use', id: 'toolu_x', name: 'Bash', input: {} }], T - 30_000), m('tool:toolu_x', 'tool', [{ type: 'tool_result', id: 'toolu_x', output: 'ok', isError: false }], T - 20_000)];
    const list = [ended, ...closedStep, silentPrompt, ...queued];
    expect(noAnswerOf(list, 'working', T + NO_ANSWER.silentMs - 1)).toBeNull();
    expect(noAnswerOf(list, 'working', T + NO_ANSWER.silentMs)).toMatchObject({ kind: 'silent', promptId: 'u2' });
  });
});

describe('ticket 1797 the card', () => {
  const state = (messages: Message[]) => ({
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
    messages: { s1: messages },
  });
  it('shows no line over queued messages and a running step', () => {
    const now = Date.now();
    const shift = (x: Message) => ({ ...x, ts: x.ts - sixMinLater + now });
    renderWithIdx(<NoAnswerCard sessionId="s1" />, { client: createFakeHost({}), state: state([delivered, thinking, bash, sniffRunning, ...queued].map(shift)) });
    expect(screen.queryByTestId('no-answer')).toBeNull();
  });
  it('still shows the line for a delivered message nobody answered', () => {
    renderWithIdx(<NoAnswerCard sessionId="s1" />, { client: createFakeHost({}), state: state([m('u2', 'user', text('and the profiles?'), Date.now() - NO_ANSWER.silentMs - 1_000, { delivered: true })]) });
    expect(screen.getByTestId('no-answer').dataset.noAnswer).toBe('silent');
  });
});

describe('ticket 1797 queued to delivered: order, no duplicates, numbering while the line drains', () => {
  it('each delivery replaces its queued copy, keeps the typed order and the "N of M" line counts down', () => {
    let list: Message[] = [delivered, thinking, bash, sniffRunning, ...queued];
    expect(queueOf(list).map((q) => q.id)).toEqual(queued.map((q) => q.id));
    const at = T + 457_000; // the CLI read them all within 100 ms, 10 ms apart (owner's rows)
    queued.forEach((q, i) => {
      const { queued: _q, queuedAs: _a, heldBy: _h, ...rest } = q as Message & { heldBy?: string };
      list = upsertMessage(list, { ...rest, ts: at + i * 10, delivered: true } as Message);
      const line = queueOf(list).map((x) => x.id);
      expect(line).toEqual(queued.slice(i + 1).map((x) => x.id)); // the rest stay in order: 1 of (7 - i) is the next one
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    });
    const users = list.filter((x) => x.role === 'user' && x.id.startsWith('q')).map((x) => x.id);
    expect(users).toEqual(queued.map((q) => q.id));
    expect(list.filter((x) => x.role === 'user')).toHaveLength(9);
  });
});

describe('ticket 1869 compacting and retrying are not silence', () => {
  it.each([
    ['compacting', { kind: 'compacting' }],
    ['retrying', { kind: 'retry', attempt: 1, maxRetries: 10, delayMs: 1000 }],
  ] as const)('no card while the chat says it is %s, and it returns when that ends', (_n, activity) => {
    const state = { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: [m('u1', 'user', text('go'), Date.now() - NO_ANSWER.silentMs * 2)] } };
    const t = renderWithIdx(<NoAnswerCard sessionId="s1" />, { state: { ...state, activity: { s1: activity } } });
    expect(screen.queryByTestId('no-answer')).toBeNull();
    act(() => { t.store.setState({ activity: {} }); });
    expect(screen.getByTestId('no-answer')).toHaveAttribute('data-no-answer', 'silent');
  });
});
