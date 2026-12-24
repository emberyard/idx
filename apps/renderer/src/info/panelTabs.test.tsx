import { MASTER_CHAT } from '#config';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rosterOf } from '../agentruns/roster';
import { runsOf } from '../agentruns/runs';
import { buildTimeline } from '../chat/timeline';
import { agentItemsOf } from '../details/useChatItems';
import type { Message, OrchBoard, OrchRow } from '../host/rpc';
import { useAccountMeta } from '../accounts/meta';
import { useLabsStore } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { StatusLine } from '../composer/StatusLine';
import { ChatInfo } from './ChatInfoView';
import { isDefaultInfoTabs, resetInfoTab, resetInfoTabs, useInfoTab } from './infoTab';
import { chatOutputs } from './outputs';
import { shownPath } from './paths';

const MIN = 60_000;
const NOW = Date.now();
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

const row = (n: number, state: OrchRow['state'], patch: Partial<OrchRow> = {}): OrchRow => ({
  childId: U(n), mainId: 's1', task: `Worker ${n}`, cli: 'claude', profileId: 'acc1', model: null, state, createdAt: NOW - n * 1000, startedAt: NOW - 3 * MIN, finishedAt: state === 'done' ? NOW : null, lastLine: '', ...patch,
});
const board = (rows: OrchRow[]): OrchBoard => ({ mainId: 's1', perMain: 4, rows, tokens: null, leadOn: true, via: 'tools', cannot: null, child: false });

/** A reply that started three helpers (one working with a job of its own, one done, one that wrote files outside the project) and wrote one file itself. */
const reply = (): Message[] => [
  makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('go')] }),
  makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [
    { type: 'tool_use', id: 'w', name: 'Agent', input: { description: 'Layout audit', subagent_type: 'Explore', prompt: 'p', model: 'sonnet' } },
    { type: 'tool_use', id: 'd', name: 'Agent', input: { description: 'Release notes', subagent_type: 'Explore', prompt: 'p' } },
    { type: 'tool_use', id: 'x', name: 'Agent', input: { description: 'Cost audit', subagent_type: 'Explore', prompt: 'p' } },
    { type: 'tool_use', id: 'own', name: 'Write', input: { file_path: '/Users/r/site/src/mine.ts', content: 'x' } },
  ] as never }),
  makeMessage({ id: 'own-r', role: 'tool', ts: 3000, parts: [{ type: 'tool_result', id: 'own', output: 'ok', isError: false }] as never }),
  makeMessage({ id: 'task:w', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-w', toolUseId: 'w', taskType: 'local_agent', description: 'Layout audit', status: 'running', background: true, startedAt: NOW - 5 * MIN, tokens: 4000, toolUses: 6 }] as never }),
  makeMessage({ id: 'task:job', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'job1', taskType: 'local_bash', description: 'pnpm test', status: 'running', background: true, startedAt: NOW - 4 * MIN, parentTaskId: 'k-w' }] as never }),
  makeMessage({ id: 'task:d', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-d', toolUseId: 'd', taskType: 'local_agent', description: 'Release notes', status: 'completed', background: true, startedAt: NOW - 9 * MIN, endedAt: NOW - 8 * MIN }] as never }),
  makeMessage({ id: 'task:x', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-x', toolUseId: 'x', taskType: 'local_agent', description: 'Cost audit', status: 'completed', background: true, startedAt: NOW - 9 * MIN, endedAt: NOW - 7 * MIN }] as never }),
  // The helper "Cost audit" wrote a report in a folder outside the project, and a picture inside it.
  makeMessage({ id: 'sub-x', role: 'assistant', ts: 1000, parentToolUseId: 'x', parts: [{ type: 'tool_use', id: 'wx', name: 'Write', input: { file_path: '/Users/someone/elsewhere/cost-report.md', content: 'x' } }] as never }),
  makeMessage({ id: 'sub-x-r', role: 'tool', ts: 2000, parentToolUseId: 'x', parts: [{ type: 'tool_result', id: 'wx', output: 'ok', isError: false }] as never }),
  makeMessage({ id: 'sub-w', role: 'assistant', ts: 4000, parentToolUseId: 'w', parts: [{ type: 'tool_use', id: 'ww', name: 'Write', input: { file_path: '/Users/r/site/shots/after.png', content: 'x' } }] as never }),
  makeMessage({ id: 'sub-w-r', role: 'tool', ts: 5000, parentToolUseId: 'w', parts: [{ type: 'tool_result', id: 'ww', output: 'ok', isError: false }] as never }),
];

const base = (messages: Message[] = reply(), extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov', profileId: 'acc1' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude', kind: 'claude-subscription' })],
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  ...extra,
});
const host = (rows: OrchRow[] = []) => createFakeHost({
  'mcp.status': () => ({ sessionId: 's1', servers: [
    { name: 'idx', status: 'connected', toolCount: 12 }, { name: 'srv-b', status: 'connected', toolCount: 5 },
    { name: 'srv-d', status: 'needs-auth', toolCount: 0 },
  ] }) as never,
  'orchestration.board': () => board(rows),
  'session.contextMap': () => ({ sessionId: 's1', cli: 'claude', level: 'breakdown', takenAt: 1, usedTokens: 134_500, maxTokens: 1_000_000, slices: [
    { key: 'messages', tokens: 41_200 }, { key: 'rules', tokens: 25_000, items: [{ name: '/Users/someone/notes/CLAUDE.md', tokens: 48_000 }, { name: '/Users/r/site/CLAUDE.md', tokens: 24_700 }] },
    { key: 'mcp', tokens: 19_500, items: [{ name: 'idx', tokens: 724 }] }, { key: 'agents', tokens: 586, items: [{ name: 'researcher', tokens: 586 }] },
    { key: 'free', tokens: 832_500 },
  ] }) as never,
} as never);

const openTab = (user: ReturnType<typeof renderWithIdx>['user'], name: string) => user.click(screen.getByRole('tab', { name }));
const nestedFolds = (el: ParentNode) => el.querySelectorAll('[data-kit="fold"] [data-kit="fold"]').length;

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } resetInfoTab(); useInfoTab.getState().set('work'); usePrefs.getState().update({ infoTabOrder: [], infoTabHidden: [] }); useAccountMeta.setState({ usage: {}, details: {} }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('ticket 1600: five flat tabs', () => {
  it('Overview, Work, Outputs, Usage, Context, Tools in a tablist; Overview opens first; one panel at a time; arrow keys move along the tabs', async () => {
    resetInfoTab();
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    const list = screen.getByRole('tablist', { name: 'Details sections' });
    expect(within(list).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Work', 'Outputs', 'Usage', 'Context', 'Tools']);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    await openTab(user, 'Work');
    screen.getByRole('tab', { name: 'Work' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Outputs' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-info-tabpanel', 'outputs');
  });

  it('the open tab is remembered for the window: another chat view of the window opens on it', async () => {
    const first = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    await openTab(first.user, 'Usage');
    expect(useInfoTab.getState().tab).toBe('usage');
    first.unmount();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    expect(screen.getByRole('tab', { name: 'Usage' })).toHaveAttribute('aria-selected', 'true');
  });

  it('no fold is rendered inside a fold in any tab (the column has none), and a list has at most one "Show all (N)" link', async () => {
    const rows = [row(1, 'working', { doing: 'Running tests', model: 'model-x' }), row(2, 'done', { result: { outcome: 'done', text: 't', filesChanged: 2, finishedAt: NOW, folder: '/Users/someone/wt/two', files: [{ path: 'docs/a.md', status: 'added' }] } })];
    const { user, container } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(rows), state: base() });
    for (const name of ['Work', 'Outputs', 'Usage', 'Context', 'Tools']) {
      await openTab(user, name);
      if (name === 'Work') await waitFor(() => expect(document.querySelector('[data-helper-jobs-toggle]')).not.toBeNull());
      if (name === 'Work') fireEvent.click(document.querySelector('[data-helper-jobs-toggle]')!);
      if (name === 'Context') await screen.findByText('Memory and instructions');
      expect(nestedFolds(container), name).toBe(0);
      expect(container.querySelectorAll('[data-kit="fold"]'), name).toHaveLength(0);
      expect(container.querySelectorAll('[data-work-show-all], [data-outputs-show-all], [data-context-show-all], [data-tools-show-all], [data-limits-show-all]').length, name).toBeLessThanOrEqual(1);
    }
  });
});

describe('ticket 1600: Work', () => {
  it('the header is the roster\'s own line (the one shared count), then the helpers as rows with model, time and Stop; a helper\'s jobs are a count that opens in place', async () => {
    const rows = [row(1, 'working', { doing: 'Running tests', model: 'model-x' }), row(2, 'done')];
    const messages = reply();
    const items = agentItemsOf(buildTimeline(messages.map((m) => ({ ...m, sessionId: 's1' })), true));
    const session = makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov', profileId: 'acc1' });
    const entries = rosterOf(runsOf(items, NOW), rows, { session, profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude', kind: 'claude-subscription' })], now: NOW });
    const { user } = renderWithIdx(<><StatusLine sessionId="s1" /><ChatInfo sessionId="s1" /></>, { client: host(rows), state: base() });
    await waitFor(() => expect(document.querySelector('[data-roster-row="w"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector(`[data-roster-row="${U(1)}"]`)).not.toBeNull());
    // One count for one thing: the Work tab header, the line above the message box and the Agents panel's header say the same words.
    const header = document.querySelector('[data-info-background] [data-roster-line]')!.textContent!;
    // ticket 1796: the line above the box names helpers only (the jobs are the header chip's); the Work header keeps the whole count.
    expect(header.startsWith(document.querySelector('[data-testid="status-line"] [data-roster-line]')!.textContent!)).toBe(true);
    expect(document.querySelectorAll('[data-info-background]')).toHaveLength(1); // ticket 1600: ONE list, no second roster
    expect(header).toMatch(/helpers? working/);
    expect(header).toContain('1 background job');
    expect(entries.length).toBeGreaterThan(0);
    // The helper: what it does, the model its call named, a Stop, and its job as a count.
    const w = document.querySelector('[data-roster-row="w"]') as HTMLElement;
    expect(w.querySelector('[data-roster-identity]')!.textContent).toMatch(/Sonnet/i);
    expect(within(w).getByRole('button', { name: 'Stop Layout audit' })).toBeInTheDocument();
    expect(document.querySelector(`[data-roster-row="${U(1)}"] [data-roster-identity]`)!.textContent).toMatch(/model-x|Model not reported/);
    expect(w.querySelector('[data-bg-job]')).toBeNull();
    await user.click(within(w).getByRole('button', { name: /^1 job/ }));
    expect(w.querySelector('[data-bg-job="job1"]')).not.toBeNull();
    // Finished ones are ONE flat list under a plain heading, not a fold.
    const fin = document.querySelector('[data-bg-finished]') as HTMLElement;
    expect(within(fin).getByRole('heading', { name: /^Finished \(\d+\)$/ })).toBeInTheDocument();
    expect(fin.querySelector('[data-roster-row="k-d"], [data-roster-row="d"]')).not.toBeNull();
    expect(nestedFolds(document.body)).toBe(0);
  });

  it('a helper with no model reported says so, never a guess', async () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    await waitFor(() => expect(document.querySelector('[data-roster-row="d"]')).not.toBeNull());
    expect(document.querySelector('[data-roster-row="d"] [data-roster-identity]')!.textContent).toMatch(/Model not reported/);
  });

  it('Stop asks first, then stops that helper', async () => {
    const calls: unknown[] = [];
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never, 'orchestration.board': () => board([]), 'session.stopTask': (p: unknown) => { calls.push(p); return undefined; } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client, state: base() });
    await user.click(await screen.findByRole('button', { name: 'Stop Layout audit' }));
    expect(calls).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(calls).toEqual([{ sessionId: 's1', taskId: 'k-w' }]);
  });

  it('a master chat keeps its own Work list: the Work tab is left out and the next tab opens', () => {
    resetInfoTab();
    useLabsStore.setState({ snapshot: { features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: 'on' as const, projects: [], cap: null }] } as never, load: 'ready' });
    const s = base();
    s.sessions = { s1: makeSession({ id: 's1', projectId: 'p1', role: 'master', profileId: 'acc1' }) } as never;
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: s });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Outputs', 'Usage', 'Context', 'Tools']);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('ticket 1600: Outputs', () => {
  const timeline = () => buildTimeline(reply().map((m) => ({ ...m, sessionId: 's1' })), true);
  it('lists the files of the chat AND its helpers, newest first, with who made them; a path outside the project is its file name with the folder in the hover', () => {
    const rows = chatOutputs(timeline(), '/Users/r/site', []);
    expect(rows.map((r) => [r.path, r.by])).toEqual([
      ['/Users/r/site/shots/after.png', 'Layout audit'],
      ['/Users/r/site/src/mine.ts', null],
      ['/Users/someone/elsewhere/cost-report.md', 'Cost audit'],
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['picture', 'changed', 'report']);
    expect(shownPath('/Users/someone/elsewhere/cost-report.md', '/Users/r/site')).toEqual({ name: 'cost-report.md', hover: 'Outside the project: ~/elsewhere' });
    expect(shownPath('/Users/r/site/shots/after.png', '/Users/r/site')).toEqual({ name: 'shots/after.png', hover: undefined });
  });

  it('files a worker chat it leads reported are listed too', () => {
    const w = row(2, 'done', { result: { outcome: 'done', text: 't', filesChanged: 2, finishedAt: NOW, folder: '/Users/someone/wt/two', files: [{ path: 'docs/a.md', status: 'added' }, { path: 'gone.ts', status: 'deleted' }] } });
    const rows = chatOutputs([], '/Users/r/site', [w]);
    expect(rows).toEqual([{ path: '/Users/someone/wt/two/docs/a.md', kind: 'report', by: 'Worker 2', at: NOW }]);
  });

  it('the tab never shows a home path as a title and says who made each file', async () => {
    const { user, container } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    await openTab(user, 'Outputs');
    const list = screen.getByRole('tabpanel');
    expect([...list.querySelectorAll('button[data-output]')].map((b) => b.getAttribute('data-output'))).toEqual(['shots/after.png', 'src/mine.ts', 'cost-report.md']);
    expect([...list.querySelectorAll('[data-output-meta]')].map((m) => m.textContent)).toEqual(['Picture · Layout audit', 'Changed file · This chat', 'Report · Cost audit']);
    expect(container.innerHTML).not.toMatch(/\/Users\//);
    expect(list.querySelector('[data-output="cost-report.md"] [data-output-title]')).toHaveAttribute('aria-description', 'cost-report.md \u00b7 Outside the project: ~/elsewhere');
    expect(within(list).queryByText(/No reports or pictures yet/)).toBeNull();
  });
});

describe('ticket 1600: Usage', () => {
  const usage = (costUsd: number, model?: string) => makeMessage({ id: 'u', sessionId: 's1', role: 'assistant', parts: [{ type: 'usage', inputTokens: 14_400_000, outputTokens: 31_800, durationMs: 1000, costUsd, totalCostUsd: costUsd, totalTokens: 14_431_800, ...(model ? { model } : {}) }] as never });
  const stateFor = (profile: Record<string, unknown>, messages: Message[]) => base(messages, { profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude', ...profile })] });

  it('on a plan the cost says what it is: a list-price estimate, not billed', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: stateFor({ kind: 'claude-subscription' }, [usage(18.35)]) });
    await openTab(user, 'Usage');
    expect(document.querySelector('[data-usage-value="Cost"]')).toHaveTextContent('$18.35');
    expect(document.querySelector('[data-usage-plan-note]')).toHaveTextContent('list-price estimate, not billed on a plan');
  });
  it('on a metered account there is no plan line', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: stateFor({ kind: 'claude-api-key', metered: true }, [usage(18.35)]) });
    await openTab(user, 'Usage');
    expect(document.querySelector('[data-usage-value="Cost"]')).toHaveTextContent('$18.35');
    expect(document.querySelector('[data-usage-plan-note]')).toBeNull();
  });
  it('a cost nobody reported reads Not reported, never $0', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: stateFor({ kind: 'claude-subscription' }, [usage(0)]) });
    await openTab(user, 'Usage');
    expect(document.querySelector('[data-usage-value="Cost"]')).toHaveTextContent('Not reported');
    expect(document.querySelector('[data-usage-plan-note]')).toBeNull();
  });
  it('the chat\'s own account limits are bars that fill with what is used: "N% used", the reset beside it', async () => {
    useAccountMeta.setState({ loaded: true, details: {}, usage: { acc1: { accountId: 'acc1', updatedAt: NOW, windows: [{ id: 'five_hour', percent: 62, resetsAt: NOW + 3_600_000, at: NOW }] } } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: stateFor({ kind: 'claude-subscription' }, [usage(1)]) });
    await openTab(user, 'Usage');
    const win = document.querySelector('[data-limits-window-row="five_hour"]') as HTMLElement;
    expect((win.querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('62%');
    expect(win.querySelector('[data-limit-value]')).toHaveTextContent(/^62% used/);
    expect(win.querySelector('[data-limit-window]')).toHaveTextContent(/resets in/);
  });
});

describe('ticket 1600: Context and Tools', () => {
  it('Context: one list by kind (biggest first), then the items that fill it as one sorted list with a kind label; home paths are a file name with the folder in the hover', async () => {
    const ctx = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: NOW, parts: [{ type: 'context', usedTokens: 134_500, maxTokens: 1_000_000, percentage: 13.5 }] as never });
    const { user, container } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base([ctx]) });
    await openTab(user, 'Context');
    const panel = screen.getByRole('tabpanel');
    await within(panel).findByText('Memory and instructions');
    const items = [...panel.querySelectorAll('[data-context-item]')];
    expect(items.map((i) => i.getAttribute('data-context-item'))).toEqual(['CLAUDE.md', 'CLAUDE.md', 'idx', 'researcher']);
    expect(items.map((i) => i.querySelector('[data-context-item-kind]')!.textContent)).toEqual(['Memory file', 'Memory file', 'Tool server', 'Custom agent']);
    expect(container.innerHTML).not.toMatch(/\/Users\//);
  });

  it('Tools: servers as rows with state and number of tools, a quiet Sign in where it is offered, and the steps used in this chat as one line', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    await openTab(user, 'Tools');
    const panel = screen.getByRole('tabpanel');
    await waitFor(() => expect(panel.querySelector('[data-server="idx"]')).not.toBeNull());
    expect([...panel.querySelectorAll('[data-server]')].map((r) => r.getAttribute('data-server'))).toEqual(['srv-d', 'idx', 'srv-b']);
    expect(panel.querySelector('[data-server="idx"]')).toHaveTextContent('connected');
    expect(panel.querySelector('[data-server="idx"] [data-server-tools]')).toHaveTextContent('12 tools');
    expect(panel.querySelector('[data-server="srv-d"]')).toHaveTextContent('needs sign-in');
    expect(within(panel.querySelector('[data-server="srv-d"]') as HTMLElement).getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(panel.querySelector('[data-tools-total]')).toHaveTextContent('17 tools in total.');
    expect(panel.querySelector('[data-tools-used]')).toHaveTextContent(/^Used in this chat: \d+ steps?$/);
  });
});

describe('ticket 1600: "Runs on" names the chat\'s own model', () => {
  const models = [
    { value: 'claude-opus-9', displayName: 'Claude Opus 9', description: 'd' },
    { value: 'claude-sonnet-9', displayName: 'Claude Sonnet 9', description: 'd' },
  ];
  // The reply's footer carried the helper's model (the busiest model of the turn was the helper's Sonnet).
  const reply1 = makeMessage({ id: 'u', sessionId: 's1', role: 'assistant', parts: [{ type: 'usage', inputTokens: 10, outputTokens: 10, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 20, model: 'claude-sonnet-9' }] as never });
  const current = () => document.querySelector('[data-agent-leg="current"]')!.textContent!;

  it('a chat set to one model shows that model even when its latest reply carries a helper\'s other model', () => {
    const s = base([reply1], { models });
    s.sessions = { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'acc1', kind: 'claude', model: 'claude-opus-9' }) } as never;
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: s });
    expect(current()).toMatch(/Opus 9/);
    expect(current()).not.toMatch(/Sonnet/);
  });
  it('a chat that lets the agent pick (auto) reads its latest reply\'s model', () => {
    const s = base([reply1], { models });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: s });
    expect(current()).toMatch(/Sonnet 9/);
  });
});

describe('ticket 1600: the person places the tabs', () => {
  const names = () => screen.getAllByRole('tab').map((t) => t.textContent);
  const menuItem = (name: string) => screen.findByRole('menuitem', { name });

  it('right-click a tab: Move left puts it first, it opens first, and only the difference from the default is stored; moving it back stores nothing', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    for (let i = 0; i < 2; i++) { fireEvent.contextMenu(screen.getByRole('tab', { name: 'Outputs' })); await user.click(await menuItem('Move left')); }
    expect(names()).toEqual(['Outputs', 'Overview', 'Work', 'Usage', 'Context', 'Tools']);
    expect(usePrefs.getState().infoTabOrder).toEqual(['outputs', 'overview', 'work', 'usage', 'context', 'tools']);
    for (let i = 0; i < 2; i++) { fireEvent.contextMenu(screen.getByRole('tab', { name: 'Outputs' })); await user.click(await menuItem('Move right')); }
    expect(names()).toEqual(['Overview', 'Work', 'Outputs', 'Usage', 'Context', 'Tools']);
    expect(usePrefs.getState().infoTabOrder).toEqual([]);
    expect(isDefaultInfoTabs(usePrefs.getState())).toBe(true);
  });

  it('Hide this tab removes it; "Show hidden tabs" lists it and brings it back; the first tab has no Move left', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Context' }));
    await user.click(await menuItem('Hide this tab'));
    expect(names()).toEqual(['Overview', 'Work', 'Outputs', 'Usage', 'Tools']);
    expect(usePrefs.getState().infoTabHidden).toEqual(['context']);
    await user.click(screen.getByRole('button', { name: 'Show hidden tabs (1)' }));
    await user.click(await menuItem('Show Context'));
    expect(names()).toEqual(['Overview', 'Work', 'Outputs', 'Usage', 'Context', 'Tools']);
    expect(usePrefs.getState().infoTabHidden).toEqual([]);
    expect(screen.queryByRole('button', { name: /Show hidden tabs/ })).toBeNull();
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Overview' }));
    await screen.findByRole('menuitem', { name: 'Move right' });
    expect(screen.queryByRole('menuitem', { name: 'Move left' })).toBeNull();
  });

  it('Work cannot be hidden while something in it needs you', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host([row(1, 'needs_you')]), state: base() });
    await waitFor(() => expect(document.querySelector(`[data-roster-row="${U(1)}"]`)).not.toBeNull());
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Work' }));
    // The menu rule: a row that cannot work here is left out, not dimmed.
    await screen.findByRole('menuitem', { name: 'Move right' });
    expect(screen.queryByRole('menuitem', { name: 'Hide this tab' })).toBeNull();
    await user.keyboard('{Escape}');
    // A stored hidden Work still shows while it needs you.
    usePrefs.getState().update({ infoTabHidden: ['work'] });
    expect(await screen.findByRole('tab', { name: 'Work' })).toBeInTheDocument();
  });

  it('Reset (Settings > Chats) puts the order and the hidden tabs back', () => {
    usePrefs.getState().update({ infoTabOrder: ['tools', 'overview', 'work', 'outputs', 'usage', 'context'], infoTabHidden: ['usage'] });
    expect(isDefaultInfoTabs(usePrefs.getState())).toBe(false);
    resetInfoTabs();
    expect(usePrefs.getState().infoTabOrder).toEqual([]);
    expect(usePrefs.getState().infoTabHidden).toEqual([]);
  });

  it('a stored order with unknown or repeated ids is cleaned on load, and a tab missing from it is put last in the default order', () => {
    usePrefs.getState().update({ infoTabOrder: ['usage', 'nope', 'usage', 'work'] });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    expect(names()).toEqual(['Usage', 'Work', 'Overview', 'Outputs', 'Context', 'Tools']);
  });
});
