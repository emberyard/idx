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
  it('the owner\'s 26 Nov case: one account, ONE bar that fills with what is left, "This chat \u00b7 resets in ..."; no other windows listed, no old figure', () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [
        { id: 'five_hour', percent: 12, resetsAt: now + 5 * H, at: now },
        { id: 'seven_day', percent: 81, resetsAt: now + 53 * H, at: now },
        { id: 'seven_day_overage_included', percent: 13, resetsAt: now + 9 * H, at: now },
        { id: 'seven_day_model_fable', percent: 14, resetsAt: now + 9 * H, at: now },
      ] },
    } } as never);
    // The transcript still holds the notice written when the week crossed 79%.
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: [limit('allowed_warning', 'warn', 'Approaching your weekly limit \u00b7 79% used')] } }) });
    const own = section('Limits').querySelector('[data-limits-account="a"]') as HTMLElement;
    expect(own.querySelector('[data-limit-value]')).toHaveTextContent(/^19% left$/);
    expect(own.querySelector('[data-limit-word]')).toBeNull();
    expect(own.querySelector('[data-limit-near]')).toBeNull();
    expect(own.textContent).not.toMatch(/79%|used/);
    expect(own.querySelector('[data-limit-window]')).toHaveTextContent(/^This chat \u00b7 resets in 2d 5h$/);
    expect((own.querySelector('[data-limit-bar]') as HTMLElement).getAttribute('data-state')).toBe('near');
    // One bar: the fill is what is LEFT, and no other window of the account is listed.
    expect((own.querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('19%');
    expect(own.querySelectorAll('[data-limit-fill]')).toHaveLength(1);
    // The other windows are one click away, closed by default, in the vendor's order, each row as before.
    expect(own.querySelector('[data-limit-more]')).toHaveTextContent('2 more limits');
    expect(own.querySelector('[data-limit-other]')).toBeNull();
  });
  it('ticket 1562: the account\'s other windows open under its bar with name, figure, reset; the table row hover lists them, tightest first', async () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [
        { id: 'five_hour', percent: 12, resetsAt: now + 5 * H, at: now },
        { id: 'seven_day', percent: 81, resetsAt: now + 53 * H, at: now },
        { id: 'seven_day_model_fable', percent: 14, resetsAt: now + 53 * H, at: now },
      ] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'five_hour', percent: 5, resetsAt: now + 2 * H, at: now }, { id: 'seven_day', percent: 40, resetsAt: now + 60 * H, at: now }] },
    } } as never);
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'a', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Spare', provider: 'claude', kind: 'claude-subscription' }),
    ] }) });
    const own = section('Limits').querySelector('[data-limits-account="a"]') as HTMLElement;
    await user.click(within(own).getByRole('button', { name: /2 more limits/ }));
    expect([...own.querySelectorAll('[data-limit-other]')].map((r) => r.getAttribute('data-limit-other'))).toEqual(['five_hour', 'seven_day_model_fable']);
    expect(own.querySelector('[data-limit-other="five_hour"]')).toHaveTextContent(/^5-hour window12% used · 88% leftResets /);
    expect(own.querySelector('[data-limit-other="seven_day_model_fable"]')).toHaveTextContent(/^Fable this week14% used · 86% leftResets /);
    await user.hover(section('Limits').querySelector('[data-limits-row="b"] [data-limits-reset] span') as HTMLElement);
    // One hover text: the tightest window (This week) first, then the 5-hour window.
    expect(await screen.findByText(/This week \u00b7[\s\S]*5-hour window \u00b7/)).toBeInTheDocument();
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

  it('Limits: every other account is a plain table row (left, resets in), most left first, amber only when low; no bars', () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 40, resetsAt: now + 53 * H }] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 84, resetsAt: now + 5 * H + 10 * 60_000 }] },
      c: { accountId: 'c', updatedAt: now, windows: [{ id: 'seven_day', percent: 10, resetsAt: now + 30 * H }] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'c', label: 'Spare', provider: 'claude', kind: 'claude-subscription' }),
    ] }) });
    const limits = section('Limits');
    expect(limits.querySelectorAll('[data-limits-account]')).toHaveLength(1);
    const table = limits.querySelector('[data-limits-table]') as HTMLElement;
    expect([...table.querySelectorAll('[data-limits-row]')].map((r) => r.getAttribute('data-limits-row'))).toEqual(['c', 'b']);
    const row = (id: string) => table.querySelector(`[data-limits-row="${id}"]`) as HTMLElement;
    expect(row('c').querySelector('[data-limits-left]')).toHaveTextContent(/^90%$/);
    expect(row('c').querySelector('[data-limits-reset]')).toHaveTextContent(/^1d 6h$/);
    expect(row('b').querySelector('[data-limits-left]')).toHaveTextContent(/^16%$/);
    expect(row('b').querySelector('[data-limits-reset]')).toHaveTextContent(/^5h 10m$/);
    expect(row('b').querySelector('[data-limits-left]')!.className).toContain('text-attn-text');
    expect(row('c').querySelector('[data-limits-left]')!.className).not.toContain('text-attn-text');
    // A plain table: no bar in any row.
    expect(table.querySelector('[role="meter"]')).toBeNull();
    expect(within(table).getByText('Claude \u00b7 Spare')).toBeInTheDocument();
  });

  it('IDX-1562: one sentence says what to act on, only when a rule fires', () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 61, resetsAt: now + 53 * H }] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 11, resetsAt: now + 29 * H }] },
    } } as never);
    const profiles = [
      makeProfile({ id: 'a', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
    ];
    const { unmount } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles }) });
    expect(section('Limits').querySelector('[data-limits-hint]')).toHaveTextContent('Claude \u00b7 Personal resets in 1d 5h with 89% unused.');
    unmount();
    // Nothing qualifies (the other account resets far out): no sentence at all.
    useAccountMeta.setState({ usage: { ...useAccountMeta.getState().usage, b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 11, resetsAt: now + 5 * 24 * H }] } } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles }) });
    expect(section('Limits').querySelector('[data-limits-hint]')).toBeNull();
  });

  it('ticket 1403: the owner\'s accounts read at a glance: own names, left and time to reset on every row, "Not reported" for a tool with no figure, a full window reads 0% in red', () => {
    const now = Date.now();
    const D = 86_400_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      main: { accountId: 'main', updatedAt: now, windows: [{ id: 'five_hour', percent: 18, resetsAt: now + 3_600_000 }, { id: 'seven_day', percent: 99, resetsAt: now + 2 * D }] },
      second: { accountId: 'second', updatedAt: now, windows: [{ id: 'seven_day', percent: 11, resetsAt: now + 5 * D }] },
      dub: { accountId: 'dub', updatedAt: now, windows: [{ id: 'seven_day', percent: 8, resetsAt: now + 3 * D }] },
      agy: { accountId: 'agy', updatedAt: now, windows: [{ id: 'claude_and_gpt_models_weekly', percent: 46, resetsAt: now + 4 * D }] },
      grok: { accountId: 'grok', updatedAt: now, windows: [{ id: 'weekly', percent: 100, resetsAt: now + D }] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'main', kind: 'claude' }) }, profiles: [
      makeProfile({ id: 'main', label: 'Main Claude Sub', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'second', label: 'Second Claude Sub', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'dub', label: 'Claude Dubmate', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'agy', label: 'Antigravity Google', provider: 'gemini', kind: 'antigravity-default' } as never),
      makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' } as never),
      makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never),
    ] }) });
    const row = (id: string) => document.querySelector(`[data-limits-row="${id}"]`) as HTMLElement;
    // An agent with several accounts is named in full ("Claude \u00b7 Dubmate"), one account by the agent's name.
    expect(within(row('second')).getByText('Claude \u00b7 Second')).toBeInTheDocument();
    expect(within(row('dub')).getByText('Claude \u00b7 Dubmate')).toHaveAttribute('aria-description', 'Claude \u00b7 Claude Dubmate');
    expect(within(row('grok')).getByText('Grok')).toBeInTheDocument();
    expect(row('second').querySelector('[data-limits-left]')).toHaveTextContent(/^89%$/);
    expect(row('second').querySelector('[data-limits-reset]')).toHaveTextContent(/^5d$/);
    expect(row('agy').querySelector('[data-limits-left]')).toHaveTextContent(/^54%$/);
    expect(document.body.textContent).not.toMatch(/claude And Gpt|cursor Models/);
    // A full window reads 0% in the danger tone; no "Limit reached" claim without a refusal.
    expect(row('grok').querySelector('[data-limits-left]')).toHaveTextContent(/^0%$/);
    expect(row('grok').querySelector('[data-limits-left]')!.className).toContain('text-danger-text');
    // Every connected account is listed, also the one that reports nothing: "Not reported", never 0.
    expect(row('cur').querySelector('[data-limits-note]')).toHaveTextContent(/^Not reported$/);
    expect(row('cur').querySelector('[data-limits-left]')).toBeNull();
  });

  it('ticket 1505: an old reading shows its age and never the warning tone; the switch link is offered only on the chat\'s own low account; accounts with no figure stay listed', () => {
    const now = Date.now();
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      own: { accountId: 'own', updatedAt: now - 3 * 86_400_000, windows: [{ id: 'seven_day', percent: 95, resetsAt: now + 86_400_000 }] },
      other: { accountId: 'other', updatedAt: now, windows: [{ id: 'seven_day', percent: 99, resetsAt: now + 86_400_000 }] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', {
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'own', kind: 'claude' as never }) },
      profiles: [
        makeProfile({ id: 'own', label: 'Own', provider: 'claude', kind: 'claude-subscription' }),
        makeProfile({ id: 'other', label: 'Other', provider: 'claude', kind: 'claude-subscription' }),
        makeProfile({ id: 'g', label: 'Gemini', provider: 'gemini' as never, kind: 'gemini-default' as never }),
        makeProfile({ id: 'k', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never }),
      ] }) });
    const own = document.querySelector('[data-limits-account="own"]') as HTMLElement;
    expect(own.querySelector('[data-limit-window]')).toHaveTextContent(/as of 3 days ago$/);
    expect(own.querySelector('[data-limit-near]')).toBeNull(); // an old reading never carries the warning sentence
    expect(own.querySelector('[data-limit-value]')).not.toHaveAttribute('data-low');
    expect(own.querySelector('[data-limit-switch]')).toBeNull(); // stale: not shown as low
    expect(document.querySelectorAll('[data-limit-switch]')).toHaveLength(0); // never on an account the chat is not using
    expect(document.querySelector('[data-limits-row="other"] [data-limits-left]')).toHaveTextContent('1%');
    // Not hidden: a tool that reports nothing is a row that says so.
    expect(document.querySelector('[data-limits-row="g"] [data-limits-note]')).toHaveTextContent('Not reported');
  });

  it('this chat\'s account leads; every other account is in the one table, a far reset is days and hours, the date is in hover text only', () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 71, resetsAt: now + 13 * H }] },
      b: { accountId: 'b', updatedAt: now, windows: [{ id: 'seven_day', percent: 12, resetsAt: now + 4 * 24 * H }] },
      c: { accountId: 'c', updatedAt: now, windows: [{ id: 'seven_day', percent: 100, resetsAt: now + 3 * 24 * H }] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'a', label: 'Dubmate', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Second', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'c', label: 'Main', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'k', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never }),
    ] }) });
    expect([...section('Limits').querySelectorAll('[data-limits-account]')].map((r) => r.getAttribute('data-limits-account'))).toEqual(['a']);
    expect(section('Limits').querySelector('[data-limit-window]')).toHaveTextContent(/^This chat \u00b7 resets in 13h$/);
    expect([...section('Limits').querySelectorAll('[data-limits-row]')].map((r) => r.getAttribute('data-limits-row'))).toEqual(['b', 'c', 'k']);
    expect(section('Limits').querySelector('[data-limits-row="b"] [data-limits-reset]')).toHaveTextContent(/^4d$/);
    expect(section('Limits').textContent).not.toMatch(/\d\d:\d\d/);
    expect(section('Limits').querySelector('[data-limits-row="c"] [data-limits-left]')).toHaveTextContent('0%');
  });
});

describe('IDX-1548: Details limits and the keyboard-only ring', () => {
  it('the stylesheet hides the ring on Details rows and chips unless the keyboard moved focus', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/html:not\(\[data-focus-kbd\]\) \[data-details-column\] :is\(button, \[role='button'\]\):focus-visible \{ outline: none; \}/);
  });
});
