import { detailsMemory } from '../details/detailsMemory';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { applySessionEvent } from '../store/reduce';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ContextMeter, LimitBanner, outputFileOf, RunningTray } from './ChatStatus';
import { setFootInView } from './footInView';
import { buildTimeline, chatTasks, latestContext, type TaskPart } from './timeline';
import { Transcript } from './Transcript';

const agentUse = (id: string): Part => ({ type: 'tool_use', id, name: 'Agent', input: { description: 'List project files', subagent_type: 'Explore', prompt: 'list' } });
const task = (o: Partial<TaskPart> = {}): TaskPart => ({
  type: 'task', taskId: 'a2f', toolUseId: 'toolu_A', taskType: 'local_agent', subagentType: 'Explore', description: 'List project files',
  status: 'running', background: false, startedAt: 1000, tokens: 29498, toolUses: 1, lastTool: 'Bash', ...o,
});
const usage: Part = { type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 2 };

/** One turn: Agent call → its own nested Bash step → report → answer. */
function subagentTurn(t: TaskPart): Message[] {
  return [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('list files')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [agentUse('toolu_A')], ts: 2 }),
    makeMessage({ id: 'task:a2f', role: 'system', parts: [t], ts: 3 }),
    makeMessage({ id: 'sub1', role: 'assistant', parentToolUseId: 'toolu_A', parts: [{ type: 'tool_use', id: 'toolu_S', name: 'Bash', input: { command: 'find .' } }], ts: 4 }),
    makeMessage({ id: 'tool:toolu_S', role: 'tool', parentToolUseId: 'toolu_A', parts: [{ type: 'tool_result', id: 'toolu_S', output: 'a\nb', isError: false }], ts: 5 }),
    makeMessage({ id: 'tool:toolu_A', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_A', output: 'There are 2 files.', isError: false }], ts: 6 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('DONE: 2 files.')], ts: 7 }),
    makeMessage({ id: 'turn:r1', role: 'system', parts: [{ type: 'worked', durationMs: 9000, toolCount: 1 }, usage], ts: 8 }),
  ];
}

describe('ticket 62 timeline', () => {
  it('nests a subagent’s steps under its Agent call as a card, not in the main flow', () => {
    const items = buildTimeline(subagentTurn(task({ status: 'completed' })), false);
    expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'agent', 'text']);
    const agent = items[2]!;
    if (agent.kind !== 'agent') throw new Error('expected agent');
    expect(agent.task?.subagentType).toBe('Explore');
    expect(agent.steps).toEqual([{ kind: 'tool', call: { id: 'toolu_S', name: 'Bash', input: { command: 'find .' }, output: 'a\nb', isError: false, startedAt: 4, endedAt: 5 } }]); // ticket 64: steps carry their times
    expect(agent.call.output).toBe('There are 2 files.');
    const work = items[1]!;
    expect(work.kind === 'work' && work.entries).toEqual([]);
  });

  it('a reply Claude starts on its own after a finished turn is its own turn, led by the background-finished row', () => {
    const msgs: Message[] = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('run tests in bg')], ts: 1 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'tool_use', id: 'toolu_B', name: 'Bash', input: { command: 'npm test', run_in_background: true } }], ts: 2 }),
      makeMessage({ id: 'task:b1', role: 'system', parts: [task({ taskId: 'b1', toolUseId: 'toolu_B', taskType: 'local_bash', subagentType: undefined, background: true, status: 'completed' })], ts: 3 }),
      makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Started.')], ts: 4 }),
      makeMessage({ id: 'turn:r1', role: 'system', parts: [{ type: 'worked', durationMs: 4000, toolCount: 1 }, usage], ts: 5 }),
      makeMessage({ id: 'context:r1', role: 'system', parts: [{ type: 'context', usedTokens: 1, maxTokens: 10, percentage: 10 }], ts: 6 }),
      makeMessage({ id: 'task-done:b1:', role: 'system', parts: [{ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: 'npm test', taskId: 'b1' }], ts: 170_000 }),
      makeMessage({ id: 'a3', role: 'assistant', parts: [textPart('Tests passed.')], ts: 170_001 }),
    ];
    const items = buildTimeline(msgs, false);
    expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text', 'notice', 'text']);
    const reply = items[4]!;
    expect(reply.kind === 'text' && reply.answer?.promptId).toBe(null);
    const first = items[2]!;
    expect(first.kind === 'text' && first.text).toBe('Started.');
  });

  it('IDX-1247: a background helper\'s finished reply folds into its own agent row, not a second row in the thread', () => {
    const msgs = subagentTurn(task({ status: 'completed', background: true }));
    msgs.push(makeMessage({ id: 'task-done:a2f:', role: 'system', parts: [{ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: 'Audit done. Nothing is broken.\n\n- 11 web links', taskId: 'a2f' }], ts: 170_000 }));
    msgs.push(makeMessage({ id: 'a3', role: 'assistant', parts: [textPart('The audit is back.')], ts: 170_001 }));
    const items = buildTimeline(msgs, false);
    expect(items.filter((i) => i.kind === 'notice')).toEqual([]);
    const agent = items.find((i) => i.kind === 'agent');
    expect(agent?.kind === 'agent' && agent.reply?.detail).toContain('Nothing is broken');
    // The same chat built again keeps the same row object (no re-render churn).
    expect(buildTimeline([...msgs], false).find((i) => i.kind === 'agent')).toBe(agent);
  });

  it('IDX-1247: the agent row shows the reply\'s first sentence and opens the whole reply in place', async () => {
    const msgs = subagentTurn(task({ status: 'completed', background: true }));
    msgs.push(makeMessage({ id: 'task-done:a2f:', role: 'system', parts: [{ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: 'Audit done. Nothing is broken.\n\n- 11 web links', taskId: 'a2f' }], ts: 170_000 }));
    const user = userEvent.setup();
    renderWithIdx(<Transcript sessionId="s1" />, { state: { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messages: { s1: msgs }, messagesLoad: { s1: { status: 'ready' as const, error: null } } } });
    expect(document.querySelector('[data-notice="task_done"]')).toBeNull();
    const row = document.querySelector('[data-subagent]') as HTMLElement;
    expect(within(row).getByTestId('subagent-result')).toHaveTextContent('Audit done.');
    expect(row.querySelector('[data-background-reply]')).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Show reply' }));
    expect(row.querySelector('[data-background-reply]')?.textContent).toContain('11 web links');
  });

  it('hides "usage available again" rows and keeps limit rows', () => {
    const msgs = [
      makeMessage({ id: 'l1', role: 'system', parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', limitStatus: 'rejected', resetsAt: 5 }], ts: 1 }),
      makeMessage({ id: 'l2', role: 'system', parts: [{ type: 'notice', kind: 'limit', title: 'Usage available again', limitStatus: 'allowed' }], ts: 2 }),
    ];
    expect(buildTimeline(msgs, false).map((i) => i.kind === 'notice' && i.part.title)).toEqual(['Usage limit reached']);
  });

  it('finds the chat’s tasks and newest context reading; a running shell’s output path from its tool result', () => {
    const msgs = subagentTurn(task());
    msgs.push(makeMessage({ id: 'context:x', role: 'system', parts: [{ type: 'context', usedTokens: 62_000, maxTokens: 200_000, percentage: 31 }], ts: 9 }));
    expect(chatTasks(msgs).map((t) => t.taskId)).toEqual(['a2f']);
    expect(latestContext(msgs)?.percentage).toBe(31);
    const bash = task({ toolUseId: 'toolu_B', taskType: 'local_bash' });
    const res = makeMessage({ id: 'tool:toolu_B', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_B', output: 'Command running in background with ID: b. Output is being written to: /tmp/x/tasks/b.output. You will be notified', isError: false }] });
    expect(outputFileOf(bash, [res])).toBe('/tmp/x/tasks/b.output');
  });
});

describe('ticket 62 store', () => {
  it('keeps activity per chat and clears it when the chat stops working', () => {
    const base = { activity: {}, liveUsage: {}, sessions: { s1: makeSession({ id: 's1', status: 'working' }) } } as never;
    const a = applySessionEvent(base, { sessionId: 's1', type: 'activity', activity: { kind: 'retry', attempt: 2, maxRetries: 5, delayMs: 100 } });
    expect(a.activity).toEqual({ s1: { kind: 'retry', attempt: 2, maxRetries: 5, delayMs: 100 } });
    const b = applySessionEvent({ ...(base as object), ...a } as never, { sessionId: 's1', type: 'status', status: 'done' });
    expect(b.activity).toEqual({});
  });
});

const chatState = (messages: Message[], status: 'working' | 'done' = 'done', extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  ...extra,
});

describe('ticket 62 rendering', () => {
  it('renders a live subagent card with type, status, tokens and a Stop that calls session.stopTask; expands to its steps', async () => {
    const { user, client, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: chatState(subagentTurn(task()), 'working') });
    const card = document.querySelector('[data-subagent]') as HTMLElement;
    expect(card).toHaveAttribute('data-status', 'running');
    expect(within(card).getByText('Explore')).toBeInTheDocument();
    expect(within(card).getByText('List project files')).toBeInTheDocument();
    expect(card).not.toHaveTextContent('29.5k tokens'); // ticket 632: tokens moved to the tooltip
    const chip = card.querySelector('[data-detail-chip]') as HTMLElement;
    await user.hover(chip);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('29.5k tokens');
    expect(within(card).getByTestId('subagent-live')).toHaveTextContent('Using Bash');
    // ticket 632: Stop asks first; Cancel keeps it running
    await user.click(within(card).getByRole('button', { name: 'Stop Explore' }));
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(card).getByText('Stop this agent? Work so far is kept.')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(within(card).queryByText('Stop this agent? Work so far is kept.')).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Stop Explore' }));
    await user.click(within(card).getByRole('button', { name: 'Stop' }));
    expect(client.calls.find((c) => c.method === 'session.stopTask')?.params).toEqual({ sessionId: 's1', taskId: 'a2f' });
    // ticket 258: the card is a chip; opening it shows the run in Details (steps live there, not in the thread).
    expect(card).not.toHaveTextContent('find .');
    await user.click(card.querySelector('[data-detail-chip]') as HTMLElement);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
    expect(detailsMemory.get('s1').active?.kind).toBe('agent');
  });

  it('ticket 518: a running worker keeps its live line at Summary level, and says Background and failed steps', async () => {
    const msgs = subagentTurn(task({ background: true })).filter((m) => m.id !== 'tool:toolu_A');
    const failedStep = makeMessage({ id: 'tool:toolu_S', role: 'tool', parentToolUseId: 'toolu_A', parts: [{ type: 'tool_result', id: 'toolu_S', output: 'nope', isError: true }], ts: 5 });
    const { setChatDetailLevel } = await import('./detailLevel');
    act(() => setChatDetailLevel('s1', 'summary'));
    renderWithIdx(<Transcript sessionId="s1" />, { state: chatState(msgs.map((m) => (m.id === 'tool:toolu_S' ? failedStep : m)), 'working') });
    expect(document.querySelector('[data-subagent]')).toBeNull();
    const line = screen.getByTestId('live-status');
    expect(line).toHaveTextContent('Using Bash');
    expect(line).toHaveTextContent('1 failed step');
  });

  it('shows compaction, hook and retry rows', () => {
    const msgs = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('/compact')], ts: 1 }),
      makeMessage({ id: 'compact:1', role: 'system', parts: [{ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 91_000, postTokens: 12_000 }], ts: 2 }),
      makeMessage({ id: 'hook:1', role: 'system', parts: [{ type: 'notice', kind: 'hook', tone: 'warning', title: 'Blocked by PreToolUse hook', detail: 'PreToolUse:Bash\nrm -rf is not allowed' }], ts: 3 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: chatState(msgs, 'working', { activity: { s1: { kind: 'retry', attempt: 2, maxRetries: 10, delayMs: 500 } } }) });
    // IDX-735: one quiet row, "Chat was shortened to free space · 91k→12k tokens"; the typed /compact folds into it
    expect(document.querySelector('[data-notice="compact"]')).toHaveTextContent(/Chat was shortened to free space\s*· 91k→12k tokens/);
    expect(screen.queryByText('/compact')).toBeNull();
    const hook = document.querySelector('[data-notice="hook"]') as HTMLElement;
    // ticket 313: calm, in plain words, with the hook's own message beside it
    expect(hook).toHaveTextContent('Blocked by your hook');
    expect(hook).toHaveTextContent('rm -rf is not allowed');
    expect(screen.getByTestId('live-status')).toHaveTextContent('Retrying… (2/10)');
  });

  it('IDX-735: a compaction is one expandable row: tokens before and after, who started it, the hooks that ran after it', async () => {
    const hook = (id: string, ts: number, title: string, detail: string): Message => makeMessage({ id, role: 'system', parts: [{ type: 'notice', kind: 'hook', title, detail }], ts });
    const msgs = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('/compact')], ts: 1 }),
      hook('h1', 2, '# claude-mem status', 'SessionStart:compact\n# claude-mem status\n\nok'),
      hook('h2', 3, 'Late-night session', 'SessionStart:compact\nLate-night session'),
      makeMessage({ id: 'compact:1', role: 'system', parts: [{ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 75_831, postTokens: 13_285 }], ts: 4 }),
      makeMessage({ id: 'compact:2', role: 'system', parts: [{ type: 'notice', kind: 'compact', title: 'Conversation compacted automatically', preTokens: 160_000 }], ts: 5 }),
      makeMessage({ id: 'compact:3', role: 'system', parts: [{ type: 'notice', kind: 'compact', tone: 'error', title: 'Compaction failed', detail: 'Not enough messages' }], ts: 6 }),
    ];
    const items = buildTimeline(msgs, false);
    expect(items.map((i) => i.kind)).toEqual(['notice', 'notice', 'notice']);
    expect(items[0]).toMatchObject({ part: { title: 'Chat was shortened to free space', detail: 'You ran /compact.\nBefore: 75.8k tokens\nAfter: 13.3k tokens\nHooks that ran after it: claude-mem status, Late-night session' } });
    expect(items[1]).toMatchObject({ part: { title: 'Chat was shortened to free space', detail: 'Claude Code compacted the conversation by itself because it was getting full.\nBefore: 160k tokens' } });
    expect(items[2]).toMatchObject({ part: { title: 'Compaction failed' } }); // a failure stays as it was
    expect(buildTimeline(msgs, false)[0]).toBe(items[0]); // same rows in = same row object out (the row memo holds)
    renderWithIdx(<Transcript sessionId="s1" />, { state: chatState(msgs) });
    const row = document.querySelectorAll('[data-notice="compact"]')[0] as HTMLElement;
    expect(row).toHaveTextContent(/Chat was shortened to free space\s*· 75\.8k→13\.3k tokens/);
    expect(row).not.toHaveTextContent('claude-mem');
    await userEvent.click(within(row).getByRole('button'));
    expect(row).toHaveTextContent('Hooks that ran after it: claude-mem status, Late-night session');
  });

  it('header: Running badge opens the tray with status, elapsed, output and Stop; context meter offers Compact now', async () => {
    const bg = task({ taskId: 'b1', toolUseId: 'toolu_B', taskType: 'local_bash', subagentType: undefined, description: 'npm test', background: true, outputFile: '/tmp/b1.output' });
    const msgs = [...subagentTurn(task({ status: 'completed', durationMs: 4200 })),
      makeMessage({ id: 'task:b1', role: 'system', parts: [bg], ts: 9 }),
      makeMessage({ id: 'context:r', role: 'system', parts: [{ type: 'context', usedTokens: 144_000, maxTokens: 200_000, percentage: 72 }], ts: 10 })];
    const { user, client } = renderWithIdx(<><RunningTray sessionId="s1" /><ContextMeter sessionId="s1" /></>, { state: chatState(msgs) });
    await user.click(screen.getByTestId('running-badge'));
    expect(screen.getByTestId('running-badge')).toHaveTextContent('1 running');
    const tray = screen.getByRole('dialog', { name: 'Jobs and sub-agents of this chat' });
    const row = tray.querySelector('[data-task="b1"]') as HTMLElement;
    expect(row).toHaveTextContent('npm test');
    expect(row).toHaveTextContent('Shell · background');
    expect(within(row).getByRole('button', { name: /Open output in/ })).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Stop npm test' }));
    expect(client.calls.find((c) => c.method === 'session.stopTask')?.params).toEqual({ sessionId: 's1', taskId: 'b1' });
    expect(tray.querySelector('[data-task="a2f"]')).toHaveTextContent('4s');
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('context-meter')).toHaveTextContent('72% context');
    await user.click(screen.getByTestId('context-meter'));
    await user.click(screen.getByRole('button', { name: 'Compact now' }));
    await act(async () => { await Promise.resolve(); });
    expect(client.calls.some((c) => c.method === 'session.send' && (c.params as { text: string }).text === '/compact')).toBe(true);
  });

  it('ticket 632: below the warn level the context chip is hidden; its panel still opens from elsewhere (the chat menu)', async () => {
    const msgs = [makeMessage({ id: 'context:r', role: 'system', parts: [{ type: 'context', usedTokens: 40_000, maxTokens: 200_000, percentage: 20 }], ts: 10 })];
    const { unmount } = renderWithIdx(<ContextMeter sessionId="s1" />, { state: chatState(msgs) });
    expect(screen.queryByTestId('context-meter')).toBeNull();
    unmount();
    renderWithIdx(<ContextMeter sessionId="s1" open anchor={{ current: document.body }} />, { state: chatState(msgs) });
    expect(screen.getByRole('dialog', { name: 'Memory' })).toHaveTextContent('Memory 20% full');
    expect(screen.getByRole('dialog', { name: 'Memory' })).not.toHaveTextContent('tokens in context');
  });

  it('ticket 632: the running chip hides while the Background work list is on screen (one place for the count)', () => {
    const bg = task({ taskId: 'b1', toolUseId: 'toolu_B', taskType: 'local_bash', subagentType: undefined, description: 'npm test', background: true });
    const msgs = [makeMessage({ id: 'task:b1', role: 'system', parts: [bg], ts: 9 })];
    renderWithIdx(<RunningTray sessionId="s1" />, { state: chatState(msgs) });
    expect(screen.getByTestId('running-badge')).toHaveTextContent('1 running');
    act(() => setFootInView('s1', true));
    expect(screen.queryByTestId('running-badge')).toBeNull();
    act(() => setFootInView('s1', null));
    expect(screen.getByTestId('running-badge')).toBeInTheDocument();
  });

  it('limit banner shows a block with its reset time, and not once the window has reset', () => {
    const soon = Date.now() + 3_600_000;
    const msgs = [makeMessage({ id: 'l1', role: 'system', parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · 5-hour limit', limitStatus: 'rejected', resetsAt: soon, tone: 'error' }] })];
    const { unmount } = renderWithIdx(<LimitBanner sessionId="s1" />, { state: chatState(msgs) });
    expect(screen.getByTestId('limit-banner')).toHaveTextContent(/5-hour limit reached · resets/);
    unmount();
    const past = [makeMessage({ id: 'l1', role: 'system', parts: [{ type: 'notice', kind: 'limit', title: 'x', limitStatus: 'rejected', resetsAt: Date.now() - 1 }] })];
    renderWithIdx(<LimitBanner sessionId="s1" />, { state: chatState(past) });
    expect(screen.queryByTestId('limit-banner')).toBeNull();
  });
});

describe('Running tray wording (design review, 13 Oct)', () => {
  it('a finished shell row does not repeat its title in the summary line; a different summary still shows', async () => {
    const same = task({ taskId: 'b1', toolUseId: 'toolu_B', taskType: 'local_bash', subagentType: undefined, description: 'Sleep 20 seconds', background: true, status: 'completed', summary: 'Background command "Sleep 20 seconds" completed (exit code 0)' });
    const other = task({ taskId: 'b2', toolUseId: 'toolu_C', taskType: 'local_bash', subagentType: undefined, description: 'npm test', background: true, status: 'completed', summary: '42 tests passed' });
    const msgs = [makeMessage({ id: 'task:b1', role: 'system', parts: [same], ts: 1 }), makeMessage({ id: 'task:b2', role: 'system', parts: [other], ts: 2 })];
    // ticket 632 (H3): finished jobs only: no chip; the chat menu opens the same tray (here: opened through its props, anchored elsewhere).
    renderWithIdx(<RunningTray sessionId="s1" open anchor={{ current: document.body }} />, { state: chatState(msgs) });
    expect(screen.queryByTestId('running-badge')).toBeNull();
    const tray = screen.getByRole('dialog', { name: 'Jobs and sub-agents of this chat' });
    expect(tray).not.toHaveTextContent('Background command "Sleep 20 seconds" completed');
    expect(tray).toHaveTextContent('42 tests passed');
  });
});
