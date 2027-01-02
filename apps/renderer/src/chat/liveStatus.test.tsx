import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_STATUS } from '#config';
import type { Activity, Message, SessionStatus } from '../host/rpc';
import { applySessionEvent } from '../store/reduce';
import { lastSignal, noteSignals } from '../store/liveSignal';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { IdxProvider } from '../store/context';
import { renderWithIdx } from '../test/render';
import { LiveStatusLine } from './LiveStatusLine';
import { Transcript } from './Transcript';
import { liveStatus, liveStatusText, quietLevel, type LiveStatusInput } from './liveStatus';
import { plainMcpStep } from '@idx/protocol/job-failure';
import { liveStepText } from './ToolStep';
import type { ToolCall } from './timeline';
import { FollowContext } from './follow';
import { buildTimeline, type TaskPart } from './timeline';

const T = 1_000_000;
const task = (o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 't1', taskType: 'local_bash', description: 'npm run dev', status: 'running', background: true, startedAt: T, ...o });
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: T });
const use = (id: string, name: string, input: unknown, ts: number, mid = id): Message => makeMessage({ id: `a-${mid}`, sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id, name, input }], ts });
const result = (id: string, ts: number): Message => makeMessage({ id: `r-${id}`, sessionId: 's1', role: 'user', parts: [{ type: 'tool_result', id, output: 'ok', isError: false }], ts });

function input(messages: Message[], o: Partial<LiveStatusInput> = {}): LiveStatusInput {
  const status = o.status ?? 'working';
  return { status, connection: 'open', items: buildTimeline(messages, status === 'working'), messages, activity: undefined as Activity | undefined, pending: 0, sending: 0, lastSignalAt: undefined, now: T + 42_000, ...o };
}

describe('ticket 404 live usage stays off the working line', () => {
  const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000)];
  it('keeps the step and the clock, and never the token counts', () => {
    const s = liveStatus(input(msgs, { usage: { inputTokens: 20_100, outputTokens: 1_250 } }))!;
    expect(s.usage).toBeUndefined();
    expect(liveStatusText(s, 'normal', T + 43_000)).toBe('Running a command · 42s');
    expect(liveStatusText(s, 'normal', T + 43_000)).not.toMatch(/in context|written so far/);
    expect(liveStatusText(liveStatus(input(msgs, { usage: { outputTokens: 830 } }))!, 'normal', T + 43_000)).toBe('Running a command · 42s');
    for (const usage of [undefined, {}, { inputTokens: 0, outputTokens: 0 }]) expect(liveStatus(input(msgs, { usage }))!.usage).toBeUndefined();
  });
  it('is not shown before the model answered, or while waiting on the person', () => {
    expect(liveStatus(input([prompt], { usage: { outputTokens: 5 } }))!.usage).toBeUndefined();
    expect(liveStatus(input(msgs, { status: 'needs_you', usage: { outputTokens: 5 } }))!.usage).toBeUndefined();
  });
  it('an error is stopped, with no working mark, or work is still going', () => {
    const stopped = liveStatus(input(msgs, { status: 'error' }))!;
    expect(stopped.kind).toBe('stopped');
    expect(stopped.label).toBe(LIVE_STATUS.copy.stoppedWaiting);
    const running = [...msgs, makeMessage({ id: 'bg', sessionId: 's1', role: 'assistant', parts: [task()], ts: T + 2000 })];
    expect(liveStatus(input(running, { status: 'error' }))!.kind).toBe('working');
    expect(liveStatus(input(running, { status: 'error' }))!.label).toBe(LIVE_STATUS.copy.stillWorking);
  });
  it('ticket 1803: a failed chat shows no "Failed - waiting for you" line (the header pill and the failure card say it once)', () => {
    renderWithIdx(<LiveStatusLine sessionId="s1" items={[]} slot="after" />, { state: { connection: 'open' as const, sessions: { s1: makeSession({ id: 's1', status: 'error' }) }, messages: { s1: msgs } } });
    expect(screen.queryByTestId('live-status')).toBeNull();
  });
  it('the line follows the store: shown from the host event, gone when the chat stops working', () => {
    const { store } = renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: { activeProjectId: 'p1', connection: 'open' as const, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: msgs }, liveUsage: { s1: { inputTokens: 900, outputTokens: 12 } } } });
    expect(screen.getByTestId('live-status').textContent).not.toMatch(/in context|written so far/);
    expect(screen.getByTestId('live-status').textContent).toMatch(/Running a command/);
    act(() => { store.setState((s) => applySessionEvent(s, { sessionId: 's1', type: 'status', status: 'idle' } as never)); });
    expect(store.getState().liveUsage.s1).toBeUndefined();
  });
});

describe('ticket 347 liveStatus: what the chat is doing now', () => {
  it('sent, before any word from the model', () => {
    const s = liveStatus(input([prompt]))!;
    expect(s.kind).toBe('sent');
    expect(liveStatusText(s, 'normal', T + 5000)).toBe('Sent · waiting for the model · 5s');
  });
  it('a send still in flight is sent even though the chat is idle', () => {
    expect(liveStatus(input([prompt], { status: 'idle', sending: 1 }))?.kind).toBe('sent');
  });
  it('a running tool is named with its time; Summary drops the arguments', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000)];
    const s = liveStatus(input(msgs))!;
    expect(s.kind).toBe('tool');
    expect(liveStatusText(s, 'normal', T + 43_000)).toBe('Running a command · 42s');
    expect(liveStatusText(s, 'summary', T + 43_000)).toBe('Running a command · 42s');
  });
  it('ticket 394: a command Claude described reads as that sentence, alone; a multi-line script without one reads as its first line', () => {
    const described = liveStatus(input([prompt, use('b1', 'Bash', { command: 'while pgrep ffmpeg; do sleep 2; done\nls', description: 'Encoding proxies' }, T + 1000)]))!;
    expect(liveStatusText(described, 'normal', T + 68_000)).toBe('Encoding proxies · 1m 7s');
    expect(liveStatusText(described, 'summary', T + 68_000)).toBe('Encoding proxies · 1m 7s');
    const bare = liveStatus(input([prompt, use('b2', 'Bash', { command: '#!/bin/bash\nset -e\ncd /repo\nnpm test' }, T + 1000)]))!;
    expect(liveStatusText(bare, 'normal', T + 43_000)).toBe('Running a command · 42s');
  });
  it('ticket 394: the line says how many jobs run in the background behind the step', () => {
    const job = (id: string): Message => makeMessage({ id: `task:${id}`, sessionId: 's1', role: 'system', parts: [task({ taskId: id, description: id })], ts: T });
    const s = liveStatus(input([prompt, job('j1'), job('j2'), use('b1', 'Bash', { command: 'sleep 9', description: 'Waiting' }, T + 1000)]))!;
    expect(liveStatusText(s, 'normal', T + 11_000)).toBe('Waiting · 10s · 2 running in Background tasks');
  });
  it('a queued follow-up does not hide that the reply is still being written', () => {
    const reply = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Here is')], ts: T + 1 });
    const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('also')], ts: T + 2 });
    expect(liveStatus(input([prompt, reply, queued]))?.kind).toBe('writing');
  });
  it('the newest running tool is the step; a finished one is not', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'a' }, T + 1000), result('b1', T + 2000), use('r1', 'Read', { file_path: '/x/y.ts' }, T + 3000)];
    expect(liveStatus(input(msgs))?.step).toMatch(/^Read/);
  });
  it('parallel sub-agents: the live line says Working (the status line above the box counts them)', () => {
    const msgs = [prompt,
      makeMessage({ id: 'a-1', sessionId: 's1', role: 'assistant', ts: T + 1000, parts: [
        { type: 'tool_use', id: 'ag1', name: 'Agent', input: { description: 'one', subagent_type: 'Explore' } },
        { type: 'tool_use', id: 'ag2', name: 'Agent', input: { description: 'two', subagent_type: 'Explore' } },
        { type: 'tool_use', id: 'ag3', name: 'Agent', input: { description: 'three', subagent_type: 'Explore' } }] }),
      result('ag3', T + 5000)];
    const s = liveStatus(input(msgs))!;
    expect(s.kind).toBe('agents');
    expect(s.label).toBe(LIVE_STATUS.copy.working); // ticket 1599: the status line above the box counts the helpers; this line only says Working
    expect(s.since).toBe(T + 1000);
  });
  it('ticket 518: one running sub-agent names what it is doing; several say how many steps failed', () => {
    const one = [prompt,
      makeMessage({ id: 'a-1', sessionId: 's1', role: 'assistant', ts: T + 1000, parts: [{ type: 'tool_use', id: 'ag1', name: 'Agent', input: { description: 'one', subagent_type: 'Explore' } }] }),
      makeMessage({ id: 'c-1', sessionId: 's1', role: 'assistant', parentToolUseId: 'ag1', ts: T + 2000, parts: [{ type: 'tool_use', id: 'x1', name: 'Grep', input: { pattern: 'foo' } }] })];
    expect(liveStatus(input(one))?.step).toBe('Using Grep');
    const two = [prompt,
      makeMessage({ id: 'a-1', sessionId: 's1', role: 'assistant', ts: T + 1000, parts: [
        { type: 'tool_use', id: 'ag1', name: 'Agent', input: { description: 'one', subagent_type: 'Explore' } },
        { type: 'tool_use', id: 'ag2', name: 'Agent', input: { description: 'two', subagent_type: 'Explore' } }] }),
      makeMessage({ id: 'c-1', sessionId: 's1', role: 'assistant', parentToolUseId: 'ag1', ts: T + 2000, parts: [{ type: 'tool_use', id: 'x1', name: 'Bash', input: { command: 'false' } }] }),
      makeMessage({ id: 'c-2', sessionId: 's1', role: 'user', parentToolUseId: 'ag1', ts: T + 3000, parts: [{ type: 'tool_result', id: 'x1', output: 'boom', isError: true }] })];
    const s = liveStatus(input(two))!;
    expect(s.step).toBeUndefined();
    expect(s.extra).toContain(LIVE_STATUS.copy.workersFailed(1));
  });
  it('thinking, writing, retrying, compacting, waiting for you, reconnecting', () => {
    const think = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'thinking', text: 'hmm' }], ts: T + 1000 });
    expect(liveStatus(input([prompt, think]))?.kind).toBe('thinking');
    const write = makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Here is')], ts: T + 1000 });
    expect(liveStatus(input([prompt, write]))?.kind).toBe('writing');
    expect(liveStatus(input([prompt], { activity: { kind: 'retry', attempt: 2, maxRetries: 10, error: 'rate_limit' } as Activity }))?.label).toBe('Retrying… (2/10)');
    expect(liveStatus(input([prompt], { activity: { kind: 'compacting' } as Activity }))?.kind).toBe('compacting');
    const wait = liveStatus(input([prompt], { status: 'needs_you' }))!;
    expect(wait.kind).toBe('waiting-you');
    expect(wait.stoppable).toBe(false);
    expect(wait.label).toBe(LIVE_STATUS.copy.waitingYou);
    // ticket 755: a tool approval and a question share the one word. The thread line does not print it.
    expect(liveStatus(input([prompt], { status: 'needs_you', pending: 1, approval: true }))?.label).toBe(LIVE_STATUS.copy.waitingYou);
    expect(liveStatus(input([prompt], { connection: 'closed' }))?.kind).toBe('reconnecting');
  });
  it('ticket 839 queued messages are not counted again on the line (each one sits right above it with its own state)', () => {
    const queued = makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('also')], ts: T + 2000, queued: true });
    const s = liveStatus(input([prompt, use('b1', 'Bash', { command: 'x' }, T + 1000), queued]))!;
    expect(s.extra).toEqual([]);
    expect(liveStatusText(s, 'normal', T + 43_000)).toBe('Running a command · 42s');
  });
  it('after the turn: only a running background task keeps a line (and it is not stoppable as a turn)', () => {
    const msgs = [prompt, makeMessage({ id: 'task:t1', sessionId: 's1', role: 'system', parts: [task()], ts: T + 1 })];
    const s = liveStatus(input(msgs, { status: 'idle' }))!;
    expect(s.kind).toBe('background');
    expect(s.label).toBe(LIVE_STATUS.copy.background(1));
    expect(s.stoppable).toBe(false);
    const done = [prompt, makeMessage({ id: 'task:t1', sessionId: 's1', role: 'system', parts: [task({ status: 'completed' })], ts: T + 1 })];
    expect(liveStatus(input(done, { status: 'idle' }))).toBeNull();
  });
  it('NEVER LIES: idle and done chips with nothing running have no status, whatever the thread holds', () => {
    const busyThread = [prompt, use('b1', 'Bash', { command: 'x' }, T + 1000)]; // a dangling tool_use in an old, ended turn
    for (const status of ['idle', 'done'] as SessionStatus[]) {
      expect(liveStatus(input(busyThread, { status }))).toBeNull();
      expect(liveStatus(input([prompt], { status }))).toBeNull();
    }
    expect(liveStatus(input(busyThread, { status: 'error' }))!.label).toBe(LIVE_STATUS.copy.stoppedWaiting);
  });
  it('quiet scale: nothing, quiet age, then the plain no-output hint', () => {
    const base = liveStatus(input([prompt], { lastSignalAt: T + 42_000 - 3000 }))!;
    expect(quietLevel(base)).toBe('none');
    // ticket 1656: an open tool is running work, never a silent agent: no quiet scale however long it prints nothing.
    const running = liveStatus(input([prompt, use('b1', 'Bash', { command: 'x' }, T + 1000)], { lastSignalAt: T + 42_000 - 3000 }))!;
    expect(quietLevel({ ...running, quietMs: LIVE_STATUS.quietHintMs * 10 })).toBe('none');
    expect(quietLevel({ ...base, quietMs: LIVE_STATUS.signalAfterMs })).toBe('age');
    expect(quietLevel({ ...base, quietMs: LIVE_STATUS.quietHintMs })).toBe('quiet');
    expect(quietLevel({ ...base, stoppable: false, quietMs: LIVE_STATUS.quietHintMs })).toBe('none');
  });
});

describe('ticket 347 LiveStatusLine in the thread', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); vi.setSystemTime(T + 10_000); });
  afterEach(() => vi.useRealTimers());
  const state = (status: SessionStatus, messages: Message[]) => ({ activeProjectId: 'p1', connection: 'open' as const, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) }, messages: { s1: messages } });

  it('shows the step with its own clock and the age of the last output (ticket 1161), then the no-output hint with Stop; goes away when the chat goes idle', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000), result('b1', T + 2000)];
    noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 9000);
    const { store, client } = renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: state('working', msgs) });
    const line = () => screen.getByTestId('live-status');
    // v5: the words, then the time it has run in its own mono span.
    expect(line().querySelector('[data-live-text]')?.textContent).toBe('Working');
    expect(line().querySelector('[data-live-clock]')?.textContent).toBe('10s');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(line().querySelector('[data-live-clock]')?.textContent).toBe('15s');
    // IDX-1177 T10: no quiet part while the agent spoke 5 s ago; it shows after 30 s of silence, in the same string, joined with " · ".
    expect(line().querySelector('[data-live-age]')).toBeNull();
    act(() => { vi.advanceTimersByTime(25_000); });
    // IDX-1183 R3-35: past 30 s the line adds the word "quiet" and does not repeat the clock.
    expect(line().querySelector('[data-live-age]')?.textContent).toBe('quiet');
    expect(line().textContent?.match(/quiet/g)).toEqual(['quiet']);
    expect(line().textContent).not.toMatch(/\s{2}|·\s*·/);
    expect(screen.queryByRole('button', { name: LIVE_STATUS.copy.stop })).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(line().textContent).toMatch(/No activity for 1m \d+s/);
    expect(line()).toHaveAttribute('data-quiet', 'quiet');
    act(() => { screen.getByRole('button', { name: LIVE_STATUS.copy.stop }).click(); });
    // IDX-1183: Stop stops at once.
    expect(client.calls.some((c) => c.method === 'session.takeQueued')).toBe(true);
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } })); });
    expect(screen.queryByTestId('live-status')).toBeNull();
  });
  it('the words a screen reader hears leave the clock out, so they do not change every second', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000)];
    renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: state('working', msgs) });
    const spoken = screen.getByRole('status');
    const first = spoken.textContent;
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByRole('status').textContent).toBe(first);
    expect(first).toBe('Running a command');
  });
  it('ticket 839 stalled: how long, why (the CLI\'s own note when it gave one), and Keep waiting / Stop / Diagnostics', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000), result('b1', T + 2000)];
    noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 9000);
    const { store } = renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: { ...state('working', msgs), sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind: 'gemini' }) } } });
    act(() => { vi.advanceTimersByTime(LIVE_STATUS.quietHintMs); });
    const line = () => screen.getByTestId('live-status');
    expect(line()).toHaveAttribute('data-stalled');
    const heard = screen.getByRole('status').textContent;
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByRole('status').textContent).toBe(heard);
    expect(heard).not.toMatch(/\d+s/);
    expect(line().querySelector('[data-live-why]')?.textContent).toBe(LIVE_STATUS.copy.stalledWhy('Gemini'));
    for (const name of [LIVE_STATUS.copy.keepWaiting, LIVE_STATUS.copy.stop, LIVE_STATUS.copy.log]) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    // The CLI's own words replace the generic why (they reach the window as a note activity).
    act(() => { store.setState((st) => applySessionEvent(st, { sessionId: 's1', type: 'activity', activity: { kind: 'note', text: 'Still waiting on Gemini. It retries quietly when it is rate-limited.' } } as never)); });
    expect(line().querySelector('[data-live-why]')?.textContent).toBe('Still waiting on Gemini. It retries quietly when it is rate-limited.');
    // Keep waiting hides the choices for this quiet stretch; the line itself stays honest.
    act(() => { screen.getByRole('button', { name: LIVE_STATUS.copy.keepWaiting }).click(); });
    expect(screen.queryByRole('button', { name: LIVE_STATUS.copy.keepWaiting })).toBeNull();
    expect(line().textContent).toMatch(/No activity for/);
    // Diagnostics opens the logs page.
    act(() => { vi.advanceTimersByTime(1000); });
  });
  it('the spoken stalled time does not change every second', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000), result('b1', T + 2000)];
    noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 9000);
    renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: state('working', msgs) });
    act(() => { vi.advanceTimersByTime(LIVE_STATUS.quietHintMs); });
    const spoken = screen.getByRole('status').textContent;
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByRole('status').textContent).toBe(spoken);
  });
  it('a finished tool drops off the line even when the work row is the same length', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000)];
    const view = renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: state('working', msgs) });
    expect(screen.getByTestId('live-status').textContent).toContain('Running a command');
    const done = [...msgs, result('b1', T + 2000)];
    view.rerender(<IdxProvider store={view.store} client={view.client}><LiveStatusLine sessionId="s1" items={buildTimeline(done, true)} /></IdxProvider>);
    expect(screen.queryByTestId('live-status')?.textContent ?? '').not.toContain('Running a command');
  });
  it('a background job that finishes is no longer counted while the reply is still working', () => {
    const job = makeMessage({ id: 'task:t1', sessionId: 's1', role: 'system', parts: [task({ taskId: 'j1' })], ts: T });
    const step = use('b1', 'Bash', { command: 'sleep 9', description: 'Waiting' }, T + 1000);
    const msgs = [prompt, job, step];
    const view = renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state: state('working', msgs) });
    expect(screen.getByTestId('live-status').textContent).toMatch(/Background task/);
    const doneJob = makeMessage({ id: 'task:t1', sessionId: 's1', role: 'system', parts: [task({ taskId: 'j1', status: 'completed' })], ts: T });
    act(() => { view.store.setState((s) => ({ messages: { ...s.messages, s1: [prompt, doneJob, step] } })); });
    expect(screen.getByTestId('live-status').textContent ?? '').not.toMatch(/Background task/);
  });
  it('ticket 839 a note does not restart the quiet clock, and the next output clears it', () => {
    noteSignals([{ sessionId: 's9', type: 'status', status: 'working' }], T);
    noteSignals([{ sessionId: 's9', type: 'activity', activity: { kind: 'note', text: 'Still waiting' } } as never], T + 20_000);
    expect(lastSignal('s9')).toBe(T);
    const st = { activity: { s9: { kind: 'note' as const, text: 'Still waiting' } }, messages: {} };
    const after = applySessionEvent(st as never, { sessionId: 's9', type: 'delta', messageId: 'm', kind: 'text', text: 'x' } as never) as { activity?: Record<string, unknown> };
    expect(after.activity?.s9).toBeUndefined();
  });
  it('ticket 839 a stalled turn is said while the work fold is open', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000), result('b1', T + 2000)];
    noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 9000);
    const items = buildTimeline(msgs, true);
    const work = items.find((i) => i.kind === 'work' && i.live);
    renderWithIdx(
      <FollowContext.Provider value={{ workId: work && work.kind === 'work' ? work.id : '', toolIds: new Set(), openId: null }}>
        <LiveStatusLine sessionId="s1" items={items} />
      </FollowContext.Provider>,
      { state: state('working', msgs) },
    );
    expect(screen.getByTestId('live-status')).not.toHaveAttribute('data-stalled');
    act(() => { vi.advanceTimersByTime(LIVE_STATUS.quietHintMs); });
    expect(screen.getByTestId('live-status')).toHaveAttribute('data-stalled');
  });
  it('ticket 1161: the live line stays under the turn; the work row names the step, so the line does not', () => {
    const msgs = [prompt, use('b1', 'Bash', { command: 'npm test' }, T + 1000)];
    const items = buildTimeline(msgs, true);
    const work = items.find((i) => i.kind === 'work' && i.live);
    renderWithIdx(
      <FollowContext.Provider value={{ workId: work && work.kind === 'work' ? work.id : '', toolIds: new Set(), openId: null }}>
        <LiveStatusLine sessionId="s1" items={items} />
      </FollowContext.Provider>,
      { state: state('working', msgs) },
    );
    // v5: the running line is the one place that names the step; the work row does not.
    expect(screen.getByTestId('live-status').textContent).toMatch(/^Working/);
    // ticket 2067: the command is named on the line itself, no row under it.
    expect(document.querySelectorAll('[data-live-command]')).toHaveLength(1);
  });
  it('ticket 755: a wait is not said again on the thread line', () => {
    renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline([prompt], true)} />, { state: state('needs_you', [prompt]) });
    expect(screen.queryByTestId('live-status')).toBeNull();
  });
});

describe('the running step shows once', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); vi.setSystemTime(T + 10_000); noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 9000); });
  afterEach(() => vi.useRealTimers());
  const SENTENCE = 'Rewrite the quiet column and leave the tests';
  const msgs = [prompt, use('b1', 'Bash', { command: 'sleep 600', description: SENTENCE }, T + 1000)];
  const run = () => renderWithIdx(<Transcript sessionId="s1" />, { state: { activeProjectId: 'p1', connection: 'open' as const, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: msgs } } });
  // Seen on the one-line rows: the work line, the live line's visible text and the step rows (an opened step's well shows the full command by design).
  const count = () => [...document.querySelectorAll('[data-work-label], [data-live-text], [data-tool-summary]')].map((e) => e.textContent ?? '').join('|').split('sleep 600').length - 1;

  it('folded steps: the work line names no step; the one running line says it in the present tense with its clock', () => {
    run();
    const head = screen.getByRole('button', { name: /step/ });
    if (head.getAttribute('aria-expanded') === 'true') act(() => { head.click(); });
    expect(document.querySelector('[data-live-step]')).toBeNull();
    // ticket 2067: a command that takes long is named on the line itself.
    expect(screen.getByTestId('live-status').querySelector('[data-live-text]')?.textContent).toBe(`Working\u00b7 ${SENTENCE}`);
    expect(screen.getByTestId('live-status').querySelector('[role=status]')).toHaveTextContent(SENTENCE);
    expect(screen.getByTestId('live-status').querySelector('[data-live-clock]')?.textContent).toMatch(/\d+s/);
  });
  it('open steps: the step row lists it as history; the running line is still the one place that says it is running', () => {
    run();
    const head = screen.getByRole('button', { name: /step/ });
    if (head.getAttribute('aria-expanded') !== 'true') act(() => { head.click(); });
    const inner = document.querySelector<HTMLElement>('[data-work-head] button[aria-expanded="false"]');
    if (inner) act(() => { inner.click(); }); // ticket 1895: a run still going keeps its own fold
    expect(count()).toBe(1);
    expect(document.querySelector('[data-live-step]')).toBeNull();
    expect(screen.getByTestId('live-status').textContent).toContain(SENTENCE);
  });
  it('while running, exactly one running line is on screen and the work line never says Working', () => {
    run();
    const head = screen.getByRole('button', { name: /step/ });
    expect(document.querySelectorAll('[data-testid="live-status"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-live-clock]')).toHaveLength(1);
    expect(head.textContent).not.toMatch(/Working|Running/);
  });
});

describe('IDX-1605 a live turn always shows what it is doing, with a running clock', () => {
  const thought = makeMessage({ id: 'a-th', sessionId: 's1', role: 'assistant', parts: [{ type: 'thinking', text: 'checking the window' }], ts: T + 1000 });
  it('a turn whose only output so far is a thought reads Thinking with a clock', () => {
    const s = liveStatus(input([prompt, thought]))!;
    expect(s.kind).toBe('thinking');
    expect(s.since).not.toBeNull();
    expect(liveStatusText(s, 'normal', T + 43_000)).toMatch(/^Thinking.* · \d/);
  });
  it('the clock does not depend on the host having spoken', () => {
    const s = liveStatus(input([prompt, thought], { lastSignalAt: undefined }))!;
    expect(s.since).toBe(T);
    // A working chat with no live work row (its last row is a finished reply) still runs a clock from the person's message.
    const noWork = liveStatus(input([prompt, makeMessage({ id: 'a-x', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'ok' }], ts: T + 2000 })], { lastSignalAt: undefined }))!;
    expect(noWork.since).not.toBeNull();
  });
  it('a chat that is not working (a turn cut by a restart) shows no working line: the restart row says so instead', () => {
    expect(liveStatus(input([prompt, thought], { status: 'idle' }))).toBeNull();
  });
});

const toolCall = (name: string): ToolCall => ({ id: 'm1', name, input: { chatId: '13ee0000-aaaa', timeoutSec: 120 }, output: null, isError: false } as unknown as ToolCall);

describe('IDX-1627 no raw tool name reaches a row', () => {
  const names = ['mcp__idx__idx_chat_wait', 'mcp__idx__idx_chat_send', 'mcp__yantra__task_create', 'mcp__some-server__do_the_thing'];
  it.each(names)('the working line, the step title and the folded step say %s in words', (name) => {
    const msgs = [prompt, use('m1', name, { chatId: '13ee0000-aaaa', timeoutSec: 120 }, T + 1000)];
    const s = liveStatus(input(msgs))!;
    for (const text of [liveStatusText(s, 'normal', T + 43_000), liveStatusText(s, 'summary', T + 43_000), s.step ?? '', s.stepShort ?? '', liveStepText(toolCall(name))]) {
      expect(text).not.toMatch(/mcp__|idx_chat|chatId|13ee|timeoutSec/);
    }
    expect(s.step).toBe(plainMcpStep(name));
  });
  it('the wait tool reads "Waiting for a chat to finish" on the working line', () => {
    const s = liveStatus(input([prompt, use('m1', 'mcp__idx__idx_chat_wait', { chatId: '13ee', timeoutSec: 120 }, T + 1000)]))!;
    expect(liveStatusText(s, 'normal', T + 43_000)).toBe('Working · Waiting for a chat to finish · 42s');
  });
});

describe('ticket 1656: a running command is told apart from a silent agent', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); vi.setSystemTime(T + 10_000); });
  afterEach(() => vi.useRealTimers());
  const CMD = 'cd /tmp && curl -sL https://example.com/opencode.zip -o opencode.zip && unzip -o opencode.zip';
  const msgs = [prompt, use('b1', 'Bash', { command: CMD }, T + 1000)];
  const state = { activeProjectId: 'p1', connection: 'open' as const, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' as SessionStatus, kind: 'opencode' }) }, messages: { s1: msgs } };

  it('a command that takes a while stays one line, "Working" with the turn time (ticket 2067), never "No activity", and drops the CLI quiet note', () => {
    noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 1000);
    const { store } = renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(msgs, true)} />, { state });
    act(() => { store.setState((st) => applySessionEvent(st, { sessionId: 's1', type: 'activity', activity: { kind: 'note', text: 'OpenCode has not reported a step for a while; it may still be thinking.' } } as never)); });
    act(() => { vi.advanceTimersByTime(144_000); });
    const line = screen.getByTestId('live-status');
    expect(line.querySelector('[data-live-text]')?.textContent).toMatch(/^Working/);
    expect(line.querySelector('[data-live-command]')).toHaveTextContent(CMD.slice(0, 20)); // ticket 2067: named on the line
    expect(line.querySelector('[data-live-clock]')?.textContent).toBe('2m 34s'); // the reply's clock
    expect(line).not.toHaveAttribute('data-stalled');
    expect(line.textContent).not.toMatch(/No activity|has not reported|Bash/); // the command's own words are the line's
    expect(screen.queryByRole('button', { name: LIVE_STATUS.copy.keepWaiting })).toBeNull();
  });
  it('the silent-agent wording stays for a turn with no tool open', () => {
    const quiet = [prompt, use('b1', 'Bash', { command: CMD }, T + 1000), result('b1', T + 2000)];
    noteSignals([{ sessionId: 's1', type: 'status', status: 'working' }], T + 9000);
    renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(quiet, true)} />, { state: { ...state, messages: { s1: quiet } } });
    act(() => { vi.advanceTimersByTime(LIVE_STATUS.quietHintMs); });
    expect(screen.getByTestId('live-status')).toHaveAttribute('data-stalled');
    expect(screen.getByTestId('live-status').textContent).toMatch(/No activity for/);
  });
  it('liveStatus: a Bash call with no description is the running label; a described one keeps its sentence', () => {
    expect(liveStatus(input(msgs))!.label).toBe(LIVE_STATUS.copy.runningCommand);
    expect(liveStatus(input(msgs))!.step).toBeUndefined();
    const described = liveStatus(input([prompt, use('b2', 'Bash', { command: CMD, description: 'Fetch the release' }, T + 1000)]))!;
    expect(liveStatusText(described, 'normal', T + 43_000)).toBe('Fetch the release \u00b7 42s');
    const note = liveStatus(input(msgs, { activity: { kind: 'note', text: 'quiet' } as Activity }))!;
    expect(note.note).toBeUndefined();
  });
});

describe('IDX-1856 a message sent while a command runs', () => {
  const sleepUse = use('b1', 'Bash', { command: 'sleep 99' }, T + 1000);
  const mid = makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('hey?')], ts: T + 50_000 });
  it('still shows the running command, not "Sent · waiting for the model" (the step belongs to the turn that is working)', () => {
    const msgs = [prompt, sleepUse, mid];
    const items = buildTimeline(msgs, true);
    const s = liveStatus(input(msgs, { items }))!;
    expect(s.kind).toBe('tool');
    expect(s.label).toBe(LIVE_STATUS.copy.runningCommand);
    const step = items.flatMap((it) => (it.kind === 'work' ? it.entries : [])).find((e) => e.kind === 'tool');
    expect(items.find((it) => it.kind === 'work' && it.entries.includes(step!))).toMatchObject({ live: true });
  });
  it('the command\'s result goes back to its own step: no orphan result, the step ends', () => {
    const msgs = [prompt, sleepUse, mid, result('b1', T + 60_000)];
    const items = buildTimeline(msgs, true);
    const calls = items.flatMap((it) => (it.kind === 'work' ? it.entries : [])).flatMap((e) => (e.kind === 'tool' ? [e.call] : []));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.output).toBe('ok');
    expect(liveStatus(input(msgs, { items }))!.kind).toBe('sent');
  });
  it('a step that never got a result in an earlier, finished turn is not running now', () => {
    const done = makeMessage({ id: 'w1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 5000, toolCount: 1 }], ts: T + 5000 });
    const next = makeMessage({ id: 'u3', sessionId: 's1', role: 'user', parts: [textPart('again')], ts: T + 9000 });
    const msgs = [prompt, sleepUse, done, next];
    expect(liveStatus(input(msgs))!.kind).toBe('sent');
  });
});
