import { AGENT_RUNS, PANEL_MENU } from '#config';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message, Permission } from '../host/rpc';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { buildTimeline, type TaskPart, type ToolCall } from '../chat/timeline';
import { agentItemsOf } from '../details/useChatItems';
import { usePaneStore } from '../panes/paneStore';
import { PanelToggles } from '../shell/PanelToggles';
import { AgentsBlock } from './AgentsBlock';
import { AgentsPane } from './AgentsPane';
import { useWorkOpen } from './agentsMemory';
import { RowDetail } from '../info/RowDetail';
import { SessionHeader } from '../chat/SessionHeader';
import { useInfoTab } from '../info/infoTab';
import { entryOfRun } from './roster';
import { runCounts, runOf, runsOf } from './runs';

const RULE = 'Create the Jira sub-task first, then spawn the agent with its key in the prompt.';
const DENIAL = `PreToolUse:Agent hook error: [/repo/.claude/require_subtask.sh]: ${RULE}`;

const use = (id: string, description: string) => ({ type: 'tool_use' as const, id, name: 'Agent', input: { description, subagent_type: 'Explore', prompt: `Prompt for ${description}` } });
const result = (id: string, output: string, isError = false): Message => makeMessage({ id: `tool:${id}`, role: 'tool', ts: 9, parts: [{ type: 'tool_result', id, output, isError }] });
const task = (toolUseId: string, o: Partial<TaskPart>): Message => makeMessage({
  id: `task:${toolUseId}`, role: 'system', ts: 5,
  parts: [{ type: 'task', taskId: `k-${toolUseId}`, toolUseId, taskType: 'local_agent', description: toolUseId, status: 'running', background: true, startedAt: 1_000, ...o } as TaskPart],
});

/** One reply with five agents: working, needs you (its step waits on a request), stopped by a rule, failed, done. */
const reply = (): Message[] => [
  makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('go')] }),
  makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [use('w', 'Unanswered replies'), use('n', 'LinkedIn channel health'), use('s', 'Console refresh'), use('f', 'Statements'), use('d', 'Jira open items')] }),
  makeMessage({ id: 'sub-n', role: 'assistant', ts: 3, parentToolUseId: 'n', parts: [{ type: 'tool_use', id: 'step-n', name: 'Bash', input: { command: 'check' } }] }),
  task('w', { description: 'Unanswered replies', summary: 'Reading console.db' }),
  task('n', { description: 'LinkedIn channel health' }),
  result('s', DENIAL, true),
  task('f', { status: 'failed', error: 'out of context', description: 'Statements', endedAt: 4_000 }),
  task('d', { status: 'completed', description: 'Jira open items', endedAt: 5_000, summary: 'Done. 12 open, 3 overdue' }),
  result('d', '12 open, 3 overdue'),
];
const asks: Permission[] = [{ id: 'p1', sessionId: 's1', tool: 'Bash', title: 'Run the Unipile check?', toolUseId: 'step-n', ts: 3, input: {} } as never];
const stateWith = (messages: Message[], extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  permissions: { s1: asks },
  ...extra,
});
const items = () => agentItemsOf(buildTimeline(reply(), true));
/** IDX-1600: a run's detail, as the Work list opens it in place under the row. */
const detailOf = (run: ReturnType<typeof runOf>, state: Record<string, unknown>) => renderWithIdx(<RowDetail e={entryOfRun(run, { session: undefined, profiles: [], now: 10_000 })} jobs={[]} sessionId="s1" projectId="p1" at={10_000} />, { state });

afterEach(() => { usePaneStore.setState({ byChat: {} }); useWorkOpen.setState({ byChat: {} }); });

describe('IDX-1515 a worker\'s final report', () => {
  it('is drawn as Markdown (heading, table, code), not as raw text', async () => {
    const md = '## Findings\n\n| file | state |\n|---|---|\n| a.ts | fixed |\n\nUse `pnpm test` to check.';
    const msgs = [...reply(), makeMessage({ id: 'sub-d', role: 'assistant', ts: 4, parentToolUseId: 'd', parts: [textPart(md)] })];
    const run = runOf(agentItemsOf(buildTimeline(msgs, true)).find((i) => i.call.id === 'd')!, 10_000);
    const { user } = detailOf(run, stateWith(msgs));
    await user.click(screen.getByRole('button', { name: /^Show all/ }));
    await screen.findByRole('heading', { name: 'Findings' }, { timeout: 15_000 });
    const note = document.querySelector('[data-work-note]') as HTMLElement;
    expect(within(note).getByRole('table')).toBeInTheDocument();
    expect(note).not.toHaveTextContent('|---|');
    expect(note.querySelector('code')).not.toBeNull();
  }, 30_000);
});

describe('IDX-1259 the agents block', () => {
  it('counts by state in its header, lists every agent that is not done, and shows a few done ones open with their result line', () => {
    const { container } = renderWithIdx(<AgentsBlock items={items()} sessionId="s1" />, { state: stateWith(reply()) });
    expect(container.querySelector('[data-agents-header]')!.textContent).toBe('5 agents · 1 working · 1 needs you · 1 stopped · 1 paused');
    expect([...container.querySelectorAll('[data-run-row]')].map((r) => r.getAttribute('data-run-state'))).toEqual(['working', 'needs', 'paused', 'stopped', 'done']);
    expect(container.querySelector('[data-agents-done-fold]')).toHaveTextContent('1 done');
    // A finished helper says what it came back with, without a click (up to AGENT_RUNS.doneShownUpTo); the fold still hides it.
    expect(container.querySelector('[data-run-row="d"] [data-run-line]')).toHaveTextContent('12 open, 3 overdue');
    fireEvent.click(container.querySelector('[data-agents-done-fold]')!);
    expect(container.querySelector('[data-run-row="d"]')).toBeNull();
  });
  it('colour is for state only: amber asks, red stopped or failed, no outline, no blue', () => {
    const { container } = renderWithIdx(<AgentsBlock items={items()} sessionId="s1" />, { state: stateWith(reply()) });
    const line = (id: string) => container.querySelector(`[data-run-row="${id}"] [data-run-line]`) as HTMLElement;
    expect(line('n')).toHaveTextContent('Asks: Run the Unipile check?');
    expect(line('n')).toHaveClass('text-attn-text');
    expect(line('s')).toHaveTextContent(`Paused by your own rule: ${RULE}`);
    expect(line('s')).toHaveClass('text-muted-foreground');
    expect(line('s')).not.toHaveClass('text-danger-text');
    expect(line('f')).toHaveTextContent('out of context');
    expect(line('f')).toHaveClass('text-danger-text');
    expect(line('w')).toHaveClass('text-muted-foreground');
    const dot = (id: string) => container.querySelector(`[data-run-frame="${id}"] [data-run-dot] span`) as HTMLElement | null;
    expect(dot('n')).toHaveClass('bg-attn');
    expect(dot('s')).not.toHaveClass('bg-danger');
    expect(dot('s')).not.toHaveClass('bg-attn');
    expect(dot('f')).toHaveClass('bg-danger');
    expect(container.querySelector('[data-run-frame="w"] [data-run-dot] svg')).not.toBeNull(); // working: the quiet loader
    const block = container.querySelector('[data-agents-block]') as HTMLElement;
    expect(block.className).not.toMatch(/border|ring|outline|blue|accent/);
  });
  it('one agent still uses the same block', () => {
    const one = reply().filter((m) => !['task:n', 'task:s', 'task:f', 'task:d', 'sub-n'].includes(m.id) && !['tool:s', 'tool:d'].includes(m.id)).map((m) => (m.id === 'a1' ? { ...m, parts: [use('w', 'Unanswered replies')] } : m));
    const { container } = renderWithIdx(<AgentsBlock items={agentItemsOf(buildTimeline(one, true))} sessionId="s1" />, { state: stateWith(one) });
    expect(container.querySelector('[data-agents-header]')).toHaveTextContent('1 agent · 1 working');
    expect(container.querySelector('[data-agents-done-fold]')).toBeNull();
  });
  it('ticket 1495: the done count is said once; with every agent done the header is the fold', () => {
    const one = reply().filter((m) => ['u1', 'a1', 'task:d', 'tool:d'].includes(m.id)).map((m) => (m.id === 'a1' ? { ...m, parts: [use('d', 'Jira open items')] } : m));
    const { container } = renderWithIdx(<AgentsBlock items={agentItemsOf(buildTimeline(one, false))} sessionId="s1" />, { state: stateWith(one) });
    expect(container.textContent).not.toMatch(/1 done.*1 done/);
    const head = container.querySelector('[data-agents-header]')!;
    expect(head.textContent).toBe('1 agent · 1 done');
    expect(container.querySelectorAll('[data-agents-done-fold]')).toHaveLength(1);
    expect(container.querySelector('[data-run-row="d"]')).not.toBeNull();
    fireEvent.click(head);
    expect(container.querySelector('[data-run-row="d"]')).toBeNull();
  });
  it('counts come from the runs: failed is stopped; a run paused by the person\'s own rule is counted apart, never as an error', () => {
    const runs = runsOf(items(), 10_000, asks);
    expect(runCounts(runs)).toEqual({ total: 5, working: 1, needs: 1, stopped: 1, paused: 1, done: 1 });
    expect(runs.find((r) => r.id === 'f')?.word).toBe('Failed');
    expect(runs.find((r) => r.id === 's')?.word).toBe(AGENT_RUNS.pausedByRule);
  });
});

describe('IDX-1600 the Agents entry in the chat header', () => {
  it('is there only while the chat has agent runs: no Agents button, no More button', () => {
    usePaneStore.setState({ byChat: {} });
    renderWithIdx(<PanelToggles />, { state: stateWith([makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('hi')] })]) });
    expect(screen.queryByRole('button', { name: /Agents/ })).toBeNull();
    expect(screen.queryByTestId('panel-more')).toBeNull();
  });
  it('IDX-1329: counts the same rows as the list: the reply\'s agents and this chat\'s workers', async () => {
    usePaneStore.setState({ byChat: {} });
    const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
    const row = (n: number, state: 'working' | 'queued' | 'done') => ({ childId: U(n), mainId: 's1', task: `Task ${n}`, cli: 'claude' as const, profileId: 'acc1', model: null, state, createdAt: n, startedAt: n, finishedAt: state === 'done' ? n : null, lastLine: '' });
    const client = createFakeHost({ 'orchestration.board': () => ({ mainId: 's1', perMain: 4, rows: [row(1, 'working'), row(2, 'queued'), row(3, 'done')], tokens: null, leadOn: true, via: 'tools' as const, cannot: null, child: false }) });
    renderWithIdx(<><PanelToggles /><AgentsPane projectId="p1" /></>, { client, state: stateWith(reply()) });
    // IDX-1574: running = the 2 running agents of the reply + 1 working worker + 1 queued worker; the 3 finished agents and the finished worker are not counted.
    expect(screen.queryByRole('button', { name: /^Agents/ })).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-agents-tab="all"]')).toHaveAttribute('data-agents-count', '4'));
    expect(document.querySelector('[data-info-background]')).toHaveAttribute('data-helpers', '4');
  });
  it('IDX-1600: Work is a Panels row of the chat menu; it opens the Work tab of Details, not a second Agents panel', async () => {
    const { store, user } = renderWithIdx(<SessionHeader />, { state: stateWith(reply(), { rightPanel: { open: false, tab: 'files' } }) });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    const item = within(screen.getByRole('menu', { name: 'Chat' })).getByRole('menuitemcheckbox', { name: /^Work/ });
    expect(item).toHaveAttribute('aria-checked', 'false');
    await user.click(item);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'info' });
    expect(useInfoTab.getState().tab).toBe('work');
    expect(PANEL_MENU.tabLabel.agents).toBe('Agents');
  });
});

describe('IDX-1600 the Work list (the one list of agents)', () => {
  const rowIds = () => [...document.querySelectorAll('[data-run-row]')].map((r) => r.getAttribute('data-run-row'));
  it('IDX-1574: the tab counts the running agents; the finished ones are one flat list; the header line says the same count', () => {
    renderWithIdx(<AgentsPane projectId="p1" />, { state: stateWith(reply()) });
    expect(screen.getByRole('tab', { name: 'All · 2' })).toHaveAttribute('aria-selected', 'true');
    // Needs you first, then the working one, then Finished (3) as ONE flat list (no fold to open).
    expect(rowIds()).toEqual(['n', 'w', 's', 'f', 'd']);
    expect(document.querySelector('[data-bg-finished]')).toHaveAttribute('data-bg-finished', '3');
    expect(document.querySelector('[data-info-background]')).toHaveTextContent('2 helpers working · 1 needs you');
    expect(document.querySelector('[data-roster-fold]')).toBeNull();
    const row = document.querySelector('[data-roster-row="s"]') as HTMLElement;
    expect(row).toHaveTextContent('Console refresh');
    expect(row.querySelector('[data-roster-ran]')).not.toBeNull();
    // The row's facts are in its detail, open in place.
    fireEvent.click(row.querySelector('[data-run-row]')!);
    expect(document.querySelector('[data-work-detail="s"] [data-roster-tokens]')).toHaveTextContent('Not reported in');
  });
  it('Stop all helpers is in the tab\'s own menu, asks first, and stops every working agent by its task', async () => {
    const { user, client } = renderWithIdx(<AgentsPane projectId="p1" />, { state: stateWith(reply()) });
    await user.click(screen.getByRole('button', { name: 'Work options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Stop all helpers' }));
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(screen.getByText('Stop the 2 running agents? Work so far is kept.')).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: /Stop the 2/ })).getByRole('button', { name: 'Stop' }));
    expect(client.calls.filter((c) => c.method === 'session.stopTask').map((c) => (c.params as { taskId: string }).taskId).sort()).toEqual(['k-n', 'k-w']);
  });
  it('has no Stop all helpers to choose when nothing works', async () => {
    const done = reply().filter((m) => ['u1', 'a1', 'task:d', 'tool:d'].includes(m.id)).map((m) => (m.id === 'a1' ? { ...m, parts: [use('d', 'Jira open items')] } : m));
    const { user } = renderWithIdx(<AgentsPane projectId="p1" />, { state: stateWith(done, { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov' }) }, permissions: {} }) });
    await user.click(screen.getByRole('button', { name: 'Work options' }));
    expect(screen.getByRole('menuitem', { name: 'Stop all helpers' })).toHaveAttribute('aria-disabled', 'true');
  });
  it('a click opens the row\'s detail in place, one at a time; Esc closes it and puts focus back on the row', () => {
    renderWithIdx(<AgentsPane projectId="p1" />, { state: stateWith(reply()) });
    fireEvent.click(document.querySelector('[data-run-row="s"]')!);
    expect(useWorkOpen.getState().byChat['s1']).toBe('s');
    expect(document.querySelectorAll('[data-work-detail]')).toHaveLength(1);
    expect(document.querySelector('[data-work-detail="s"] [data-run-reason="rule"]')).not.toBeNull();
    fireEvent.click(document.querySelector('[data-run-row="f"]')!);
    expect([...document.querySelectorAll('[data-work-detail]')].map((d) => d.getAttribute('data-work-detail'))).toEqual(['f']);
    fireEvent.keyDown(document.querySelector('[data-run-row="f"]')!, { key: 'Escape' });
    expect(document.querySelector('[data-work-detail]')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-run-row="f"]'));
  });
});

describe('IDX-1600 one row\'s detail, open in place', () => {
  it('a rule that stopped it says so in plain words, with the rule\'s name and its own message, and only the actions that exist', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const run = runOf(items().find((i) => i.call.id === 's')!, 10_000);
    const { container, user } = detailOf(run, stateWith(reply()));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const why = container.querySelector('[data-run-reason="rule"]') as HTMLElement;
    expect(why).toHaveTextContent('It never started. Your rule require_subtask.sh stopped it before it began.');
    expect(why).toHaveTextContent(RULE);
    expect(screen.queryByRole('button', { name: /Create sub-task/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Retry/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: AGENT_RUNS.run.copyRule }));
    expect(writeText).toHaveBeenCalledWith(RULE);
    // The order: reason, what it was asked, what it did.
    const order = [...container.querySelectorAll('[data-run-reason], [data-testid="agent-prompt"], [data-work-did]')].map((e) => e.getAttribute('data-run-reason') ?? e.getAttribute('data-testid') ?? 'did');
    expect(order).toEqual(['rule', 'agent-prompt', 'did']);
  });
  it('asked-to is three lines; a done run shows its result as message text', () => {
    const run = runOf(items().find((i) => i.call.id === 'd')!, 10_000);
    const { container } = detailOf(run, stateWith(reply()));
    expect(container.querySelector('[data-testid="agent-prompt"]')).toHaveClass('line-clamp-3');
    expect(screen.getByTestId('agent-result')).toHaveTextContent('12 open, 3 overdue');
  });
});
