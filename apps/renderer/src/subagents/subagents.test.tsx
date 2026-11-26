import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUBAGENT_BOARD } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import type { TaskPart } from '../chat/timeline';
import { runningWorkCount } from '../chat/jobs';
import { hasSubagentWork, liveRows, stateSignature, subagentRows } from './rows';
import { SubagentBoard } from './SubagentBoard';
import { SubagentTree } from './SubagentTree';
import { useSubagentBoard } from './boardStore';

const NOW = Date.now();
const call = (id: string, type: string, description: string) => makeMessage({ id: `m-${id}`, role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: type, description, prompt: 'p' } }] as never });
const result = (id: string, output: string, isError = false) => makeMessage({ id: `r-${id}`, role: 'user' as const, ts: 2, parts: [{ type: 'tool_result', id, output, isError }] as never });
const task = (o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 't1', toolUseId: 'toolu_1', taskType: 'local_agent', subagentType: 'explorer', description: 'Scan the repo', status: 'running', background: true, startedAt: NOW - 90_000, ...o });
const taskMsg = (t: TaskPart) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts: 3 });
const shellTask = (o: Partial<TaskPart> = {}) => task({ taskId: 'j1', toolUseId: undefined, taskType: 'local_bash', subagentType: undefined, description: 'python3 pull2.py --all', ...o });

describe('IDX-704 rows', () => {
  it('Claude: a running sub-agent has its name, role, state and elapsed start; a finished one keeps its figure', () => {
    const rows = subagentRows([call('toolu_1', 'explorer', 'Scan the repo'), taskMsg(task({ summary: 'Reading src/app.ts' }))], true, NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'agent', name: 'explorer', role: 'Scan the repo', state: 'running', lastLine: 'Reading src/app.ts' });
    const done = subagentRows([call('toolu_1', 'explorer', 'Scan the repo'), taskMsg(task({ status: 'completed', endedAt: NOW - 1000, durationMs: 89_000, summary: 'Found 3 files' })), result('toolu_1', 'Found 3 files')], false, NOW);
    expect(done[0]).toMatchObject({ state: 'done', elapsedMs: 89_000, lastLine: 'Found 3 files' });
  });
  it('a failed sub-agent says why; background jobs are listed (running first, failed kept)', () => {
    const msgs = [call('toolu_1', 'explorer', 'Scan'), taskMsg(task({ status: 'failed', error: 'Out of context', endedAt: NOW })), taskMsg(shellTask())];
    const rows = subagentRows(msgs, false, NOW);
    expect(rows.map((r) => `${r.kind}:${r.state}`)).toEqual(['job:running', 'agent:failed']);
    expect(rows[1]!.lastLine).toBe('Out of context');
    expect(runningWorkCount(msgs, false)).toBe(1);
  });
  it('Gemini: an Agent call with no task event runs while the chat works', () => {
    const rows = subagentRows([call('c1', 'codebase_investigator', 'Investigate the build')], true, NOW);
    expect(rows[0]).toMatchObject({ name: 'codebase_investigator', state: 'running', startedAt: null });
  });
  it('a chat that never used a sub-agent costs nothing and lists none', () => {
    const msgs = [makeMessage({ id: 'u', role: 'user' as const, ts: 1, parts: [{ type: 'text', text: 'hi' }] as never })];
    expect(hasSubagentWork(msgs)).toBe(false);
    expect(subagentRows(msgs, false, NOW)).toEqual([]);
  });
  it('liveRows: running, and ended within the recent window; an end nobody reported is old', () => {
    const base = { key: 'k', kind: 'agent' as const, name: 'n', role: '', startedAt: null, elapsedMs: null, lastLine: null, ref: null };
    const rows = [
      { ...base, key: 'a', state: 'running' as const, endedAt: null },
      { ...base, key: 'b', state: 'done' as const, endedAt: NOW - 1000 },
      { ...base, key: 'c', state: 'done' as const, endedAt: NOW - SUBAGENT_BOARD.recentMs - 1 },
      { ...base, key: 'd', state: 'done' as const, endedAt: null },
    ];
    expect(liveRows(rows, NOW).map((r) => r.key)).toEqual(['a', 'b']);
    expect(stateSignature(rows)).toContain('a=running');
  });
});

describe('IDX-704 tree and board', () => {
  beforeEach(() => useSubagentBoard.getState().set(false));
  afterEach(() => vi.useRealTimers());
  const state = (kind: 'claude' | 'grok' = 'claude', status: 'idle' | 'working' = 'working') => ({
    activeProjectId: 'p1', projects: {}, profiles: [],
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, status, title: 'Main chat' } as never) },
    messagesLoad: { s1: { status: 'ready' as const, error: null } },
    messages: { s1: [call('toolu_1', 'explorer', 'Scan the repo'), taskMsg(task({ summary: 'Reading src/app.ts' })), taskMsg(shellTask())] },
  });

  it('the tree is a closed fold with the count; opening it lists each child with state, elapsed and last line; nothing opens by itself', async () => {
    const s = state();
    const { user } = renderWithIdx(<SubagentTree session={s.sessions.s1} nested />, { state: s as never });
    const tree = await screen.findByText(/1 sub-agent · 1 background job · 2 running/);
    expect(tree).toBeInTheDocument();
    expect(document.querySelector('[data-sub-row]')).toBeNull();
    await user.click(screen.getByRole('button', { name: SUBAGENT_BOARD.copy.treeToggle }));
    const row = document.querySelector('[data-sub-row="agent:toolu_1"]') as HTMLElement;
    expect(row).toHaveTextContent('explorer');
    expect(row).toHaveTextContent('Scan the repo');
    expect(row).toHaveTextContent('Running · 1m');
    expect(row).toHaveTextContent('Reading src/app.ts');
    expect(row.querySelector('[data-cli-mark="claude"]')).not.toBeNull();
    expect(document.querySelector('[data-sub-row="job:j1"]')).toHaveTextContent('pull2 · all');
  });

  it('a chat with nothing to show has no tree at all', () => {
    const s = state();
    s.messages.s1 = [];
    renderWithIdx(<SubagentTree session={s.sessions.s1} nested={false} />, { state: s as never });
    expect(document.querySelector('[data-sub-tree]')).toBeNull();
  });

  it('the board groups by chat, counts what runs, and a working chat on a CLI that reports none says "not reported"', async () => {
    const s = state();
    s.sessions = { ...s.sessions, s2: makeSession({ id: 's2', projectId: 'p1', kind: 'grok', status: 'working', title: 'Grok chat' } as never) } as never;
    (s as never as { messagesLoad: Record<string, unknown> }).messagesLoad.s2 = { status: 'ready', error: null };
    (s.messages as Record<string, unknown[]>).s2 = [];
    renderWithIdx(<SubagentBoard />, { state: s as never });
    const board = await screen.findByTestId('subagent-board');
    await within(board).findByText('Main chat');
    expect(board.querySelector('[data-board-total]')).toHaveTextContent('2 running');
    expect(board.querySelector('[data-board-silent="s2"]')).toHaveTextContent(SUBAGENT_BOARD.copy.notReported('Grok Build'));
    expect(board.querySelector('[data-board-chat="s2"]')).toBeNull();
  });

  it('the board says nothing is running when nothing is, and does not list a Grok chat that is idle', async () => {
    const s = state('grok', 'idle');
    s.messages.s1 = [];
    renderWithIdx(<SubagentBoard />, { state: s as never });
    expect(await screen.findByText(SUBAGENT_BOARD.copy.none)).toBeInTheDocument();
    expect(document.querySelector('[data-board-not-reported]')).toBeNull();
  });

  it('progress lines refresh at most once a minute, while a change of state shows at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const s = state();
    s.messages.s1 = [call('toolu_1', 'explorer', 'Scan'), taskMsg(task({ summary: 'first line', startedAt: Date.now() - 5000 }))];
    const { store } = renderWithIdx(<SubagentTree session={s.sessions.s1} nested={false} />, { state: s as never });
    act(() => { screen.getByRole('button', { name: SUBAGENT_BOARD.copy.treeToggle }).click(); });
    expect(document.querySelector('[data-sub-last]')?.textContent).toBe('first line');
    const set = (t: TaskPart) => act(() => { store.setState((st) => ({ messages: { ...st.messages, s1: [call('toolu_1', 'explorer', 'Scan'), taskMsg(t)] } })); });
    set(task({ summary: 'second line', startedAt: Date.now() - 5000 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SUBAGENT_BOARD.settleMs + 10); });
    expect(document.querySelector('[data-sub-last]')?.textContent).toBe('first line');
    await act(async () => { await vi.advanceTimersByTimeAsync(SUBAGENT_BOARD.refreshMs); });
    expect(document.querySelector('[data-sub-last]')?.textContent).toBe('second line');
    set(task({ summary: 'third line', status: 'failed', error: 'boom', endedAt: Date.now() }));
    await act(async () => { await vi.advanceTimersByTimeAsync(SUBAGENT_BOARD.settleMs + 10); });
    expect(document.querySelector('[data-sub-state-id]')?.getAttribute('data-sub-state-id')).toBe('failed');
  });
});

describe('IDX-704 first line', () => {
  it('a row\'s first real progress line shows at once; only later lines wait for the minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      const base = { activeProjectId: 'p1', projects: {}, profiles: [], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' } as never) }, messagesLoad: { s1: { status: 'ready' as const, error: null } } };
      const { store } = renderWithIdx(<SubagentTree session={base.sessions.s1} nested={false} />, { state: { ...base, messages: { s1: [call('toolu_1', 'explorer', 'Scan'), taskMsg(task())] } } as never });
      await act(async () => { await vi.advanceTimersByTimeAsync(SUBAGENT_BOARD.settleMs + 10); });
      act(() => { screen.getByRole('button', { name: SUBAGENT_BOARD.copy.treeToggle }).click(); });
      expect(document.querySelector('[data-sub-last]')?.textContent).toBe('Running in the background');
      act(() => { store.setState((st) => ({ messages: { ...st.messages, s1: [call('toolu_1', 'explorer', 'Scan'), taskMsg(task({ summary: 'step 1' }))] } })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(SUBAGENT_BOARD.settleMs + 10); });
      expect(document.querySelector('[data-sub-last]')?.textContent).toBe('step 1');
    } finally { vi.useRealTimers(); }
  });
});

describe('ticket 1495: the tree after a restart (8 agents, 5 jobs)', () => {
  // Hand-written shapes: one general agent started in this reply, seven resumed ones whose Agent calls are not in the loaded chat,
  // and jobs whose starting call is not loaded (named from the task's own command).
  const resumed = Array.from({ length: 7 }, (_, i) => taskMsg(task({ taskId: `r${i}`, toolUseId: `old_${i}`, subagentType: undefined, description: `Lane ${i} worker`, startedAt: NOW - 30_000 })));
  const jobs = [
    taskMsg(shellTask({ taskId: 'j1', toolUseId: 'gone_1', description: 'cd /w && pnpm check:pr > out.log 2>&1; echo exit ${PIPESTATUS[0]}', startedAt: NOW - 20_000 })),
    taskMsg(shellTask({ taskId: 'j2', toolUseId: 'gone_2', description: 'timeout 580 pnpm check:pr > out.log 2>&1', startedAt: NOW - 20_000 })),
  ];
  const messages = [call('toolu_g', 'general-purpose', 'Side panel PR 1362 review'), taskMsg(task({ taskId: 'g', toolUseId: 'toolu_g', subagentType: 'general-purpose', description: 'Side panel PR 1362 review', startedAt: NOW - 10_000 })), ...resumed, ...jobs];

  it('every running agent has a row, so the rows agree with the running count', () => {
    const rows = subagentRows(messages, true, NOW);
    expect(rows.filter((r) => r.kind === 'agent')).toHaveLength(8);
    expect(rows.filter((r) => r.state === 'running')).toHaveLength(runningWorkCount(messages, true));
  });

  it('rows carry plain names: never the bare word "Agent", never a status echo or a time limit', () => {
    const names = subagentRows(messages, true, NOW).map((r) => r.name);
    expect(names).toContain('Side panel PR 1362 review');
    expect(names).toContain('Lane 0 worker');
    expect(names).not.toContain('Agent');
    expect(names.some((n) => /PIPESTATUS|timeout 580/.test(n))).toBe(false);
  });

  it('a running row under a minute says so instead of a frozen "0s"', async () => {
    const s = { activeProjectId: 'p1', projects: {}, profiles: [], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' } as never) }, messagesLoad: { s1: { status: 'ready' as const, error: null } }, messages: { s1: messages } };
    const { user } = renderWithIdx(<SubagentTree session={s.sessions.s1} nested />, { state: s as never });
    await user.click(await screen.findByRole('button', { name: SUBAGENT_BOARD.copy.treeToggle }));
    const states = [...document.querySelectorAll('[data-sub-state]')].map((e) => e.textContent);
    expect(states.length).toBeGreaterThan(0);
    expect(states.every((t) => t === `Running · ${SUBAGENT_BOARD.copy.underAMinute}`)).toBe(true);
  });
});
