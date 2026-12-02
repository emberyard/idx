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
  it('ticket 1562: every window of the account is visible at once, no fold; each bar fills with what is USED and the words say both shares', () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [
        { id: 'five_hour', percent: 12, resetsAt: now + 5 * H, at: now },
        { id: 'seven_day', percent: 81, resetsAt: now + 53 * H, at: now },
        { id: 'seven_day_overage_included', percent: 13, resetsAt: now + 9 * H, at: now },
        { id: 'seven_day_model_fable', percent: 14, resetsAt: now + 53 * H, at: now },
      ] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: [limit('allowed_warning', 'warn', 'Approaching your weekly limit \u00b7 79% used')] } }) });
    const own = section('Limits').querySelector('[data-limits-account="a"]') as HTMLElement;
    expect([...own.querySelectorAll('[data-limits-window-row]')].map((r) => r.getAttribute('data-limits-window-row'))).toEqual(['five_hour', 'seven_day', 'seven_day_model_fable']);
    expect([...own.querySelectorAll('[data-limit-fill]')].map((f) => (f as HTMLElement).style.width)).toEqual(['12%', '81%', '14%']);
    expect([...own.querySelectorAll('[data-limit-value]')].map((f) => f.textContent)).toEqual(['12% used \u00b7 88% left', '81% used \u00b7 19% left', '14% used \u00b7 86% left']);
    expect(within(section('Limits')).queryByRole('button', { name: /more limit/i })).toBeNull();
    expect(section('Limits').querySelector('[data-limit-more], [data-limit-near]')).toBeNull();
    expect(own.querySelector('[data-limits-own]')).toHaveTextContent('This chat');
    const week = own.querySelector('[data-limits-window-row="seven_day"]') as HTMLElement;
    expect(week.querySelector('[data-limit-bar]')!.getAttribute('data-state')).toBe('near');
    expect(week.querySelector('[data-limit-value]')!.className).toContain('text-attn-text');
    expect((own.querySelector('[data-limits-window-row="five_hour"] [data-limit-bar]') as HTMLElement).getAttribute('data-state')).toBe('ok');
    expect(week.querySelector('[data-limit-window]')).toHaveTextContent(/resets in 2d 5h$/);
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

  it('ticket 1562: accounts sit under their agent, the chat\'s agent and account first, then plan tier; quiet lines for Not reported', () => {
    const now = Date.now();
    const D = 86_400_000;
    const win = (id: string, percent: number, reset: number) => ({ id, percent, resetsAt: now + reset, at: now });
    useAccountMeta.setState({ loaded: true,
      details: { pro: { plan: 'Pro' }, max5: { plan: 'Max 5x' }, max20: { plan: 'Max 20x' }, own: { plan: 'Pro' }, agyU: { plan: 'Ultra' } } as never,
      usage: {
        pro: { accountId: 'pro', updatedAt: now, windows: [win('seven_day', 40, 3 * D)] },
        max5: { accountId: 'max5', updatedAt: now, windows: [win('seven_day', 40, 3 * D)] },
        max20: { accountId: 'max20', updatedAt: now, windows: [win('five_hour', 20, 3_600_000), win('seven_day', 30, 3 * D)] },
        own: { accountId: 'own', updatedAt: now, windows: [win('seven_day', 40, 3 * D)] },
        agyU: { accountId: 'agyU', updatedAt: now, windows: [win('claude_and_gpt_models_weekly', 46, 4 * D)] },
      } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'own', kind: 'claude' }) }, profiles: [
      makeProfile({ id: 'pro', label: 'Alpha', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'max5', label: 'Beta', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'max20', label: 'Gamma', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'own', label: 'Zeta', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'agyU', label: 'Antigravity Google', provider: 'gemini', kind: 'antigravity-default' } as never),
      makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' } as never),
    ] }) });
    const limits = section('Limits');
    const groups = [...limits.querySelectorAll('[data-limits-group]')];
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Claude', 'Antigravity', 'Cursor']);
    expect([...groups[0]!.querySelectorAll('[data-limits-account]')].map((r) => r.getAttribute('data-limits-account'))).toEqual(['own', 'max20', 'max5', 'pro']);
    expect(groups[0]!.querySelector('[data-limits-account="own"] [data-limits-own]')).toHaveTextContent('This chat');
    expect(groups[0]!.querySelector('[data-limits-account="max20"] [data-limits-plan]')).toHaveTextContent('Max 20x');
    expect([...groups[0]!.querySelectorAll('[data-limits-account="max20"] [data-limits-window-row]')].map((r) => r.getAttribute('data-limits-window-row'))).toEqual(['five_hour', 'seven_day']);
    expect(groups[1]!.querySelector('[data-limits-account="agyU"] [data-limits-plan]')).toHaveTextContent('Ultra');
    expect(groups[2]!.querySelector('[data-limits-account="cur"] [data-limits-note]')).toHaveTextContent(/^Not reported$/);
    expect(groups[2]!.querySelector('[data-limit-value]')).toBeNull();
    expect(limits.textContent).not.toMatch(/\d\d:\d\d/);
  });

  it('ticket 1562: a weekly window with a lot unused that resets soon says "Use before it resets" and is listed under "Use first", soonest first; a 5-hour window, a small remainder and a far reset are not', () => {
    const now = Date.now();
    const H = 3_600_000;
    const win = (id: string, percent: number, reset: number) => ({ id, percent, resetsAt: now + reset, at: now });
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [win('five_hour', 5, H), win('seven_day', 61, 53 * H)] },
      b: { accountId: 'b', updatedAt: now, windows: [win('seven_day', 11, 29 * H)] },
      c: { accountId: 'c', updatedAt: now, windows: [win('seven_day', 20, 10 * H)] },
      d: { accountId: 'd', updatedAt: now, windows: [win('seven_day', 70, 10 * H)] },
      e: { accountId: 'e', updatedAt: now, windows: [win('seven_day', 20, 23 * H)] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: ['a', 'b', 'c', 'd', 'e'].map((id) => makeProfile({ id, label: id.toUpperCase(), provider: 'claude', kind: 'claude-subscription' })) }) });
    const limits = section('Limits');
    expect([...limits.querySelectorAll('[data-use-first-item]')].map((r) => r.getAttribute('data-use-first-item'))).toEqual(['c', 'e']);
    expect(limits.querySelector('[data-use-first-item="c"]')).toHaveTextContent('Claude \u00b7 C \u00b7 This week \u00b7 80% left \u00b7 resets in 10h');
    expect(limits.querySelector('[data-limits-account="c"] [data-limit-use-before]')).toHaveTextContent('Use before it resets');
    expect(limits.querySelector('[data-limits-account="a"] [data-limit-use-before]')).toBeNull();
    expect(limits.querySelectorAll('[data-limit-use-before]')).toHaveLength(2);
  });

  it('ticket 1562: nothing to use first means no list; a used-up window is red; an old reading shows its age and is never amber; the switch link is on the chat\'s account only', () => {
    const now = Date.now();
    const H = 3_600_000;
    useAccountMeta.setState({ loaded: true, details: {}, usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 100, resetsAt: now + 5 * H, at: now }] },
      b: { accountId: 'b', updatedAt: now - 3 * 86_400_000, windows: [{ id: 'seven_day', percent: 95, resetsAt: now + 5 * H, at: now - 3 * 86_400_000 }] },
    } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { profiles: [
      makeProfile({ id: 'a', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
      makeProfile({ id: 'b', label: 'Spare', provider: 'claude', kind: 'claude-subscription' }),
    ] }) });
    const limits = section('Limits');
    expect(limits.querySelector('[data-limits-use-first]')).toBeNull();
    const own = limits.querySelector('[data-limits-account="a"] [data-limit-value]') as HTMLElement;
    expect(own).toHaveTextContent('100% used \u00b7 0% left');
    expect(own.className).toContain('text-danger-text');
    const old = limits.querySelector('[data-limits-account="b"]') as HTMLElement;
    expect(old.querySelector('[data-limit-window]')).toHaveTextContent(/as of 3 days ago$/);
    expect(old.querySelector('[data-limit-value]')!.className).not.toContain('text-attn-text');
    expect(limits.querySelectorAll('[data-limit-switch]')).toHaveLength(1);
    expect(limits.querySelector('[data-limits-account="a"] [data-limit-switch]')).not.toBeNull();
  });
});

describe('IDX-1548: Details limits and the keyboard-only ring', () => {
  it('the stylesheet hides the ring on Details rows and chips unless the keyboard moved focus', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/html:not\(\[data-focus-kbd\]\) \[data-details-column\] :is\(button, \[role='button'\]\):focus-visible \{ outline: none; \}/);
  });
});
