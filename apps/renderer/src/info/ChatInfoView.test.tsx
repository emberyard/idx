import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatInfo } from './ChatInfoView';
import { useAccountMeta } from '../accounts/meta';
import { CONTEXT_METER } from '#config';

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } useAccountMeta.setState({ usage: {}, details: {} }); });

const base = (kind: 'claude' | 'codex', extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) },
  profiles: [kind === 'codex' ? makeProfile({ id: 'a', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' }) : makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })],
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind }) },
  activeSessionByProject: { p1: 's1' },
  ...extra,
});
const section = (name: string) => screen.getByRole('region', { name });

const openMore = async (user: ReturnType<typeof renderWithIdx>['user']) => { await user.click(within(section('More')).getByRole('button', { name: /More/ })); };
const openOthers = async (user: ReturnType<typeof renderWithIdx>['user']) => { await user.click(within(section('Other accounts')).getByRole('button')); };
const NO_SERVERS = () => createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never });

describe('Details column (v5)', () => {
  it('a CLI that reports no breakdown or tool servers says so in words, never zeros', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { state: base('codex') });
    expect(within(section('Context')).getByText(/first reading arrives with the first reply/)).toBeInTheDocument();
    expect(within(section('Context')).queryByText(/0%/)).toBeNull();
    // The breakdown fold under More only exists when there is something in it to open.
    await openMore(user);
    expect(screen.queryByRole('region', { name: 'What fills the context' })).toBeNull();
    expect(within(section('Tool servers')).getByText('Not reported by Codex.')).toBeInTheDocument();
  });

  const limit = (limitStatus: string, tone: string, title: string) => makeMessage({ id: 'lim', sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'notice', kind: 'limit', title, limitStatus, tone, resetsAt: Date.now() + 3_600_000 }] as never });
  it('"Limit reached" is said only when the limit IS reached; a limit that is near is a sentence in the Limits block, in amber', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: [limit('allowed_warning', 'warn', 'Approaching your weekly limit · 77% used')] } }) });
    expect(within(section('Status')).queryByText('Limit reached')).toBeNull();
    expect(within(section('Status')).getByText('Ready')).toBeInTheDocument();
    const near = document.querySelector('[data-limit-near]')!;
    // A notice with no reading behind it says the words only; the figure it froze when it was written is never shown.
    expect(near).toHaveTextContent(/^Approaching your weekly limit\.$/);
    expect(near.className).toContain('text-attn-text');
    expect(within(section('Limits')).getByText(/Approaching your weekly limit/)).toBeInTheDocument();
  });
  it('the owner\'s 26 Nov case: one row, one reading; the sentence never carries an old figure; the 5-hour and Fable windows are one click away', async () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [
        { id: 'five_hour', percent: 12, resetsAt: now + 5 * H, at: now },
        { id: 'seven_day', percent: 81, resetsAt: now + 9 * H, at: now },
        { id: 'seven_day_overage_included', percent: 13, resetsAt: now + 9 * H, at: now },
        { id: 'seven_day_model_fable', percent: 14, resetsAt: now + 9 * H, at: now },
      ] },
    } } as never);
    // The transcript still holds the notice written when the week crossed 79%.
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: [limit('allowed_warning', 'warn', 'Approaching your weekly limit · 79% used')] } }) });
    const own = section('Limits').querySelector('[data-limits-account="a"]') as HTMLElement;
    expect(own.querySelector('[data-limit-value]')).toHaveTextContent(/^81% used · 19% left$/);
    // One state word for the row (Low), in the row's own meta line; never a second sentence.
    expect(own.querySelector('[data-limit-word]')).toHaveTextContent(/^Running low$/);
    expect(own.querySelector('[data-limit-near]')).toBeNull();
    expect(own.textContent).not.toMatch(/79%/);
    expect(own.querySelector('[data-limit-window]')).toHaveTextContent(/^Running low · This week · Resets /);
    expect((own.querySelector('[data-limit-bar]') as HTMLElement).getAttribute('data-state')).toBe('near');
    // IDX-1548: the chat's own account lists all its windows open, no fold.
    expect(within(own).queryByRole('button', { name: /more limits/ })).toBeNull();
    expect(own.querySelector('[data-limit-more]')).toBeNull();
    expect([...own.querySelectorAll('[data-limit-other]')].map((r) => r.getAttribute('data-limit-other'))).toEqual(['five_hour', 'seven_day_model_fable']);
    // Every window gets the same row: name, figure, a bar (fill = what is used), the reset.
    expect(own.querySelector('[data-limit-other="five_hour"]')).toHaveTextContent(/^5-hour window12% used · 88% leftResets /);
    expect(own.querySelector('[data-limit-other="seven_day_model_fable"]')).toHaveTextContent(/^Fable this week14% used · 86% leftResets /);
    expect((own.querySelector('[data-limit-other="five_hour"] [data-limit-fill]') as HTMLElement).style.width).toBe('12%');
    expect((own.querySelector('[data-limit-other="seven_day_model_fable"] [data-limit-fill]') as HTMLElement).style.width).toBe('14%');
  });
  it('a blocked limit says "Limit reached" in the status and no amber sentence under the account', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: [limit('rejected', 'error', 'Usage limit reached · 5-hour limit')] } }) });
    expect(within(section('Status')).getByText('Limit reached')).toBeInTheDocument();
    expect(document.querySelector('[data-limit-near]')).toBeNull();
  });

  const geminiState = (messages: unknown[]) => base('claude', {
    profiles: [makeProfile({ id: 'g', label: 'Gemini', provider: 'gemini' as never, kind: 'gemini-default' as never })],
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'g', kind: 'gemini' as never }) },
    messages: { s1: messages },
  });
  const reading = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'context', usedTokens: 50_000, maxTokens: 1_000_000, percentage: 5 }] as never });

  it('Context for an agent with no breakdown shows the same total as the ring, never "Not reported"', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: geminiState([reading]) });
    const block = section('Context');
    expect(within(block).getByRole('heading', { name: 'Context · 5.0% used' })).toBeInTheDocument();
    expect(block.querySelector('[data-context-window]')).toHaveTextContent('50k / 1M');
    expect(within(block).queryByText(/Not reported/)).toBeNull();
    expect(block.querySelector('[data-context-estimate]')).toBeNull();
  });

  it('Context for an agent with no breakdown splits the total from the chat itself and marks it as an estimate (the split is under More)', async () => {
    const talk = [
      makeMessage({ id: 'u', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'x'.repeat(4000) }] as never }),
      makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'y'.repeat(8000) }] as never }),
      reading,
    ];
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: geminiState(talk) });
    expect(section('Context').querySelector('[data-context-estimate]')).toHaveTextContent('estimate');
    await openMore(user);
    await user.click(screen.getByRole('button', { name: /Context by kind/ }));
    const block = section('Context by kind');
    expect(block.querySelector('[data-bucket-row="yours"]')).toHaveTextContent('Your messages');
    expect(block.querySelector('[data-bucket-row="replies"]')).toHaveTextContent('Agent replies');
    expect(block.querySelector('[data-bucket-row="other"]')).toHaveTextContent('Everything else');
    expect(block.querySelector('[data-bucket-row="free"]')).toBeInTheDocument();
  });

  it('Context fills up and has its own steps: 40% plain, 82% and 90% amber "Close to full", 97% red "Almost full", never a plan-limit word', () => {
    const at = (pct: number) => makeMessage({ id: `c${pct}`, sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'context', usedTokens: pct * 6000, maxTokens: 600_000, percentage: pct }] as never });
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never, 'session.contextMap': () => ({ sessionId: 's1', cli: 'claude', level: 'total', takenAt: 1, usedTokens: 0, maxTokens: 600_000, slices: [] }) as never });
    const step = (pct: number) => {
      const r = renderWithIdx(<ChatInfo sessionId="s1" />, { client, state: base('claude', { messages: { s1: [at(pct)] } }) });
      const bar = section('Context').querySelector('[data-context-level]')!;
      const out = { level: bar.getAttribute('data-context-level'), word: section('Context').querySelector('[data-context-step]')?.textContent ?? null, fill: (bar.querySelector('[data-bucket="used"]') as HTMLElement | null)?.className ?? '' };
      r.unmount();
      return out;
    };
    expect(step(40)).toMatchObject({ level: 'ok', word: null });
    const near = step(90);
    expect(near).toMatchObject({ level: 'near', word: CONTEXT_METER.copy.near });
    expect(near.fill).toContain('bg-attn');
    expect(step(82).level).toBe('near');
    const full = step(97);
    expect(full).toMatchObject({ level: 'full', word: CONTEXT_METER.copy.full });
    expect(full.fill).toContain('bg-danger');
    expect(`${near.word} ${full.word}`).not.toMatch(/Limit reached|Near limit|Running low|left/);
  });

  it('Context: one line "Context · N% used" with used / window in mono, ONE stacked bar; the rows per plain-word bucket (free space last) are under More', async () => {
    const ctx = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'context', usedTokens: 134_500, maxTokens: 1_000_000, percentage: 13.5 }] as never });
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: null, servers: [] }) as never,
      'session.contextMap': () => ({ sessionId: 's1', cli: 'claude', level: 'breakdown', takenAt: 1, usedTokens: 134_500, maxTokens: 1_000_000, slices: [
        { key: 'messages', tokens: 41_200 }, { key: 'rules', tokens: 25_000 }, { key: 'mcp', tokens: 19_500 }, { key: 'tools', tokens: 18_100 },
        { key: 'system', tokens: 20_000 }, { key: 'skills', tokens: 10_700 }, { key: 'buffer', tokens: 33_000 }, { key: 'free', tokens: 832_500 },
      ] }) as never,
    });
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client, state: base('claude', { messages: { s1: [ctx] } }) });
    const ctxBlock = section('Context');
    // The block is one line: "Context · 13% used" at the label, the window in mono, one bar.
    expect(within(ctxBlock).getByRole('heading', { name: 'Context · 13% used' })).toBeInTheDocument();
    expect(ctxBlock.querySelector('[data-context-window]')).toHaveTextContent('134.5k / 1M');
    expect(ctxBlock.querySelector('[data-context-estimate]')).toBeNull(); // reported by the agent: no tag
    expect(ctxBlock.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect(ctxBlock.querySelector('[data-bucket-row]')).toBeNull();
    // The rows by kind are under More.
    await openMore(user);
    await user.click(await screen.findByRole('button', { name: /Context by kind/ }));
    const block = section('Context by kind');
    expect(await within(block).findByText('Memory and instructions')).toBeInTheDocument();
    expect([...ctxBlock.querySelectorAll('[data-bucket]')].map((s) => s.getAttribute('data-bucket'))).toEqual(['messages', 'memory', 'servers', 'tools', 'other']);
    const rows = [...block.querySelectorAll('[data-bucket-row]')].map((r) => r.getAttribute('data-bucket-row'));
    expect(rows).toEqual(['messages', 'memory', 'servers', 'tools', 'other', 'free']);
    expect(within(block).getByText('Free')).toBeInTheDocument();
    for (const name of ['Messages', 'Tool servers', 'Built-in tools', 'Everything else']) expect(within(block).getByText(name)).toBeInTheDocument();
  });
  it('Context of an agent that reports only a total: the bar and "N% used", no rows and no explanation', () => {
    const ctx = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'context', usedTokens: 200_000, maxTokens: 1_000_000, percentage: 20 }] as never });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('codex', { messages: { s1: [ctx] } }) });
    const block = section('Context');
    expect(within(block).getByRole('heading', { name: 'Context · 20% used' })).toBeInTheDocument();
    expect(block.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect(block.querySelector('[data-bucket-row]')).toBeNull();
    expect(block.querySelectorAll('p')).toHaveLength(0);
  });

  it('this chat first: what it is doing, what it runs on, its limit, its context in one line, its files; everything else is under More', () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [
      { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/r/research/report.html', content: 'x' } },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/r/src/a.ts', old_string: 'a', new_string: 'b' } },
      { type: 'tool_result', id: 't2', output: 'ok', isError: false },
    ] as never })];
    const permission = makePermission({ id: 'p', sessionId: 's1', tool: 'Bash', input: { command: 'ls' } });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: msgs }, permissions: { s1: [permission] } }) });
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(regions).toEqual(['Status', 'Runs on', 'Limits', 'Context', 'Outputs', 'More']);
    const status = section('Status');
    expect(within(status).getByText('Needs you')).toBeInTheDocument();
    expect(within(status).getByText('You: 1 question or approval.')).toBeInTheDocument();
    const outputs = section('Outputs');
    expect(within(outputs).getByText('report.html')).toBeInTheDocument();
    expect(within(outputs).getByText('Changed files')).toBeInTheDocument();
  });

  it('the work behind the chat is ONE count line (the one the thread and the sidebar say), and "Runs on" appears once', () => {
    const msgs = [
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 'd', name: 'Agent', input: { description: 'Jira open items', subagent_type: 'Explore', prompt: 'p' } }] as never }),
      makeMessage({ id: 'task:d', sessionId: 's1', role: 'system', ts: 5, parts: [{ type: 'task', taskId: 'k-d', toolUseId: 'd', taskType: 'local_agent', description: 'Jira open items', status: 'completed', background: true, startedAt: 1_000, endedAt: 5_000, summary: 'Done. 12 open' }] as never }),
      makeMessage({ id: 'tool:d', sessionId: 's1', role: 'tool', ts: 9, parts: [{ type: 'tool_result', id: 'd', output: '12 open', isError: false }] as never }),
    ];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: msgs } }) });
    const labels = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(labels.filter((l) => l === 'Runs on')).toHaveLength(1);
    // The helper ended before the person last wrote? No message from the person here, so it counts as finished now.
    expect(section('Background work').querySelector('[data-info-background]')).toHaveTextContent('1 finished');
    expect(labels.some((l) => l?.startsWith('1 agent'))).toBe(false);
  });

  it('Context is one line: the share and the window in mono; the breakdown is under More', () => {
    const msgs = [makeMessage({ id: 'c', sessionId: 's1', role: 'assistant', parts: [{ type: 'context', usedTokens: 61_200, maxTokens: 272_000, percentage: 22.5 }] as never })];
    renderWithIdx(<ChatInfo sessionId="s1" />, { state: base('codex', { messages: { s1: msgs } }) });
    const ctx = section('Context');
    expect(within(ctx).getByRole('heading', { name: 'Context · 23% used' })).toBeInTheDocument();
    expect(within(ctx).getByText('61.2k / 272k')).toBeInTheDocument();
  });

  it('nothing waiting: the status says Ready and that nothing needs you', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude') });
    const status = section('Status');
    expect(within(status).getByText('Ready')).toBeInTheDocument();
    expect(status).toHaveTextContent('Nothing needs you in this chat.');
  });

  // ticket 1274 (real-app sweep 17): "Used in this chat > Tool servers 2" sat above "Start the chat to see its tool servers".
  it('a chat that is not running names the tool servers it used, instead of contradicting the count above', async () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [
      { type: 'tool_use', id: 't1', name: 'mcp__github__search_issues', input: {} }, { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'tool_use', id: 't2', name: 'mcp__linear__list_issues', input: {} }, { type: 'tool_result', id: 't2', output: 'ok', isError: false },
    ] as never })];
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: msgs } }) });
    await openMore(user);
    const servers = section('Tool servers');
    expect(await within(servers).findByText('github')).toBeInTheDocument();
    expect(within(servers).getByText('linear')).toBeInTheDocument();
    expect(within(servers).getByText(/These 2 were used in this chat/)).toBeInTheDocument();
    expect(within(servers).queryByText('Start the chat to see its tool servers.')).toBeNull();
  });

  it('usage rows (under More) use plain words, no "input, cache included" jargon', async () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [{ type: 'usage', inputTokens: 12_400_000, outputTokens: 9_600, durationMs: 1000, costUsd: 4.64, totalCostUsd: 4.64, totalTokens: 12_409_600 }] as never })];
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: msgs } }) });
    await openMore(user);
    await user.click(within(section('Usage of this chat')).getByRole('button', { name: /Usage of this chat/ }));
    const usage = section('Usage of this chat');
    expect(within(usage).queryByText(/cache included|\(output\)/)).toBeNull();
    expect(within(usage).getByText('Read')).toBeInTheDocument();
    expect(within(usage).getByText('Written')).toBeInTheDocument();
  });

  it('a chat that used servers the host does not list names them, never "No tool servers" under a count', async () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [
      { type: 'tool_use', id: 't1', name: 'mcp__github__search_issues', input: {} }, { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'tool_use', id: 't2', name: 'mcp__linear__list_issues', input: {} }, { type: 'tool_result', id: 't2', output: 'ok', isError: false },
    ] as never })];
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: createFakeHost({ 'mcp.status': () => ({ sessionId: 's1', servers: [] }) as never }), state: base('claude', { messages: { s1: msgs } }) });
    await openMore(user);
    const servers = section('Tool servers');
    expect(await within(servers).findByText('github')).toBeInTheDocument();
    expect(within(servers).queryByText('No tool servers in this chat.')).toBeNull();
  });

  it('Limits: one row for each account with what is left; amber at 20% left or less, a plain reading above it', async () => {
    const now = Date.now();
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 84, resetsAt: now + 86_400_000 }] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 40, resetsAt: now + 86_400_000 }] },
    } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
    ] }) });
    await openOthers(user);
    const rows = document.querySelectorAll('[data-limits-account]');
    expect(rows).toHaveLength(2);
    const a = document.querySelector('[data-limits-account="a"]')!;
    const b = document.querySelector('[data-limits-account="b"]')!;
    expect(within(a as HTMLElement).getByText('Personal')).toBeInTheDocument();
    expect(a.querySelector('[data-limit-value]')).toHaveTextContent(/^84% used · 16% left$/);
    expect(a.querySelector('[data-limit-value]')).toHaveAttribute('data-low');
    expect(b.querySelector('[data-limit-value]')).toHaveTextContent(/^60% left$/);
    expect(b.querySelector('[data-limit-value]')).not.toHaveAttribute('data-low');
    expect(a.querySelector('[data-limit-bar]')).not.toBeNull();
  });

  it('ticket 1403: the owner\'s accounts read at a glance: own names, plain window words, a reset on every row, a bar that fills with what is left', async () => {
    const now = Date.now();
    const D = 86_400_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      main: { accountId: 'main', updatedAt: now, windows: [{ id: 'five_hour', percent: 18, resetsAt: now + 3_600_000 }, { id: 'seven_day', percent: 99, resetsAt: now + 2 * D }] },
      second: { accountId: 'second', updatedAt: now, windows: [{ id: 'seven_day', percent: 11, resetsAt: now + 5 * D }] },
      dub: { accountId: 'dub', updatedAt: now, windows: [{ id: 'seven_day', percent: 8, resetsAt: now + 3 * D }] },
      agy: { accountId: 'agy', updatedAt: now, windows: [{ id: 'claude_and_gpt_models_weekly', percent: 46, resetsAt: now + 4 * D }] },
      cur: { accountId: 'cur', updatedAt: now, windows: [{ id: 'plan_weekly', percent: 62, resetsAt: now + 9 * D }, { id: 'cursor_models_weekly', percent: 100, resetsAt: now + 9 * D }] },
      grok: { accountId: 'grok', updatedAt: now, windows: [{ id: 'weekly', percent: 100, resetsAt: now + D }] },
    } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'main', label: 'Main Claude Sub', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'second', label: 'Second Claude Sub', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'dub', label: 'Claude Dubmate', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'agy', label: 'Antigravity Google', provider: 'gemini', kind: 'antigravity-default' } as never),
      makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' } as never),
      makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never),
    ] }) });
    await openOthers(user);
    const row = (id: string) => document.querySelector(`[data-limits-account="${id}"]`) as HTMLElement;
    // The account's short name (ticket 1402's one rule; the mark says Claude), not "Claude · Main Claude Sub" cut to "Claude · Main…".
    // Inside the Other accounts fold an agent with several accounts is named in full ("Claude · Main"), never "Main" alone.
    expect(within(row('main')).getByText('Claude · Main')).toBeInTheDocument();
    expect(within(row('second')).getByText('Claude · Second')).toBeInTheDocument();
    expect(within(row('dub')).getByText('Claude · Dubmate')).toBeInTheDocument();
    // The mark is decorative: the agent and the full account name stay on hover and for a screen reader.
    expect(within(row('dub')).getByText('Claude · Dubmate')).toHaveAttribute('aria-description', 'Claude \u00b7 Claude Dubmate');
    // One account of an agent: the agent's name.
    expect(within(row('grok')).getByText('Grok')).toBeInTheDocument();
    // What is left is the whole figure; the window and its reset are the line under it, on every account, not only the one in use.
    expect(row('second').querySelector('[data-limit-value]')).toHaveTextContent(/^89% left$/);
    expect(row('second').querySelector('[data-limit-window]')).toHaveTextContent(/^This week · Resets /);
    // A vendor's quota id never shows raw ("claude And Gpt Models", "cursor Models").
    expect(row('agy').querySelector('[data-limit-window]')).toHaveTextContent(/^Claude and GPT Models this week · Resets /);
    expect(row('cur').querySelector('[data-limit-window]')).toHaveTextContent(/^Cursor Models · Resets /);
    // The account's other pool is one click away, never dropped.
    expect(row('cur').querySelector('[data-limit-more]')).toHaveTextContent('1 more limit');
    expect(document.body.textContent).not.toMatch(/claude And Gpt|cursor Models/);
    // The bar fills with what is used: 46% used fills 46%; a used-up plan is a full red bar, never a full amber one.
    expect((row('agy').querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('46%');
    // A full window (nothing left) is drawn Reached on every row (this chat's or not): red, full track, red outline. With no refusal
    // from the agent its figure stays "0% left" (only a refusal says "Limit reached").
    expect(row('grok').querySelector('[data-limit-value]')).toHaveTextContent(/^0% left$/);
    expect((row('grok').querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('100%');
    expect(row('grok').querySelector('[data-limit-bar]')).toHaveAttribute('data-state', 'reached');
    expect(row('grok').querySelector('[data-limit-bar]')!.className).toContain('ring-danger');
    expect(row('grok').querySelector('[data-limit-value]')!.className).toContain('text-danger-text');
    expect(row('grok').textContent).not.toMatch(/Near|Running low/);
  });

  it('ticket 1505: the bar is what is USED on every row (100 used full, 70 used 70%, 12 used 12%, 0 used empty), and a window with no percent is never a bar', async () => {
    const now = Date.now();
    const D = 86_400_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 100, resetsAt: now + D }] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 70, resetsAt: now + D }] },
      c: { accountId: 'c', updatedAt: now, windows: [{ id: 'seven_day', percent: 12, resetsAt: now + D }] },
      d: { accountId: 'd', updatedAt: now, windows: [{ id: 'seven_day', percent: 0, resetsAt: now + D }] },
    } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: ['a', 'b', 'c', 'd'].map((id) => makeProfile({ id, label: `Acct ${id}`, provider: 'claude', kind: 'claude-subscription' })) }) });
    await openOthers(user);
    const fill = (id: string) => (document.querySelector(`[data-limits-account="${id}"] [data-limit-fill]`) as HTMLElement).style.width;
    expect([fill('a'), fill('b'), fill('c'), fill('d')]).toEqual(['100%', '70%', '12%', '0%']);
    // One rule on every row: the spent one is red (0% left, no refusal yet); 30% and more left is plain.
    const val = (id: string) => document.querySelector(`[data-limits-account="${id}"] [data-limit-value]`) as HTMLElement;
    expect(val('a')).toHaveTextContent('0% left');
    expect(val('a')).toHaveAttribute('data-spent');
    expect(val('a')).toHaveAttribute('data-state', 'reached');
    expect(val('b')).not.toHaveAttribute('data-low');
    expect(val('b')).toHaveTextContent('30% left');
    expect(val('c')).not.toHaveAttribute('data-low');
  });

  it('ticket 1505: an old reading shows its age and never the warning tone; the switch link is offered only on the chat\'s own low or spent account; accounts with no figure fold into one line', async () => {
    const now = Date.now();
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      own: { accountId: 'own', updatedAt: now - 3 * 86_400_000, windows: [{ id: 'seven_day', percent: 95, resetsAt: now + 86_400_000 }] },
      other: { accountId: 'other', updatedAt: now, windows: [{ id: 'seven_day', percent: 99, resetsAt: now + 86_400_000 }] },
    } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', {
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'own', kind: 'claude' as never }) },
      profiles: [
        makeProfile({ id: 'own', label: 'Own', provider: 'claude', kind: 'claude-subscription' }),
        makeProfile({ id: 'other', label: 'Other', provider: 'claude', kind: 'claude-subscription' }),
        makeProfile({ id: 'g', label: 'Gemini', provider: 'gemini' as never, kind: 'gemini-default' as never }),
        makeProfile({ id: 'k', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never }),
      ] }) });
    await openOthers(user);
    const own = document.querySelector('[data-limits-account="own"]') as HTMLElement;
    expect(own.querySelector('[data-limit-window]')).toHaveTextContent(/as of 3 days ago$/);
    expect(own.querySelector('[data-limit-near]')).toBeNull(); // an old reading never carries the warning sentence
    expect(own.querySelector('[data-limit-value]')).not.toHaveAttribute('data-low');
    expect(own.querySelector('[data-limit-switch]')).toBeNull(); // stale: not shown as low
    const other = document.querySelector('[data-limits-account="other"]') as HTMLElement;
    expect(other.querySelector('[data-limit-switch]')).toBeNull(); // never on an account the chat is not using
    expect(other.querySelector('[data-limit-window]')).not.toHaveTextContent(/as of /);
    expect(document.querySelectorAll('[data-limits-quiet]')).toHaveLength(1);
    expect(document.querySelector('[data-limits-account="g"]')).toBeNull();
  });

  it('this chat\'s account leads; every other account is ONE fold that counts what matters; a far reset is a clock time with the day', async () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 71, resetsAt: now + 13 * H }] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 12, resetsAt: now + 4 * 24 * H }] },
      c: { accountId: 'c', updatedAt: now, windows: [{ id: 'seven_day', percent: 100, resetsAt: now + 3 * 24 * H }] },
    } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'a', label: 'Dubmate', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Second', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'c', label: 'Main', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'k', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never }),
    ] }) });
    expect([...section('Limits').querySelectorAll('[data-limits-account]')].map((r) => r.getAttribute('data-limits-account'))).toEqual(['a']);
    expect(section('Limits').querySelector('[data-limit-window]')).toHaveTextContent(/^This week · Resets (Today|Tomorrow) \d\d:\d\d$/);
    const others = section('Other accounts');
    expect(others.querySelector('[data-limits-others-count]')).toHaveTextContent('1 with room · 1 at limit · 1 no figure');
    expect(others.querySelector('[data-limits-account]')).toBeNull();
    await openOthers(user);
    expect(others.querySelector('[data-limits-account="b"] [data-limit-window]')).toHaveTextContent(/Resets (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d$/);
    expect(others.querySelector('[data-limits-account="c"] [data-limit-value]')).toHaveTextContent('0% left');
    expect(others.querySelector('[data-limits-account="c"] [data-limit-value]')).toHaveAttribute('data-state', 'reached');
    expect(others.querySelector('[data-limits-account="c"] [data-limit-value]')).not.toHaveAttribute('data-low');
  });
});

describe('IDX-1548: Details limits and the keyboard-only ring', () => {
  it('the chat\'s own account lists every window open (no "N more limits" fold); other accounts keep theirs', async () => {
    const now = Date.now();
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [
        { id: 'five_hour', percent: 12, resetsAt: now + 3_600_000, at: now },
        { id: 'seven_day', percent: 81, resetsAt: now + 86_400_000, at: now },
        { id: 'seven_day_model_fable', percent: 14, resetsAt: now + 86_400_000, at: now },
      ] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', {}) });
    const own = section('Limits').querySelector('[data-limits-account="a"]') as HTMLElement;
    expect(own.querySelector('[data-limits-own-all]')).not.toBeNull();
    expect(own.querySelector('[data-limit-more]')).toBeNull();
    expect(own.querySelectorAll('[data-limit-other]')).toHaveLength(2);
  });
  it('the stylesheet hides the ring on Details rows and chips unless the keyboard moved focus', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/html:not\(\[data-focus-kbd\]\) \[data-details-column\] :is\(button, \[role='button'\]\):focus-visible \{ outline: none; \}/);
  });
});
