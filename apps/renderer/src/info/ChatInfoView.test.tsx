import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { INFO_PAGE } from '#config';
import { ChatInfo } from './ChatInfoView';

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });

const base = (kind: 'claude' | 'codex', extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) },
  profiles: [kind === 'codex' ? makeProfile({ id: 'a', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' }) : makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })],
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind }) },
  activeSessionByProject: { p1: 's1' },
  ...extra,
});
const section = (name: string) => screen.getByRole('region', { name });

const NO_SERVERS = () => createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never });

describe('Info column', () => {
  it('an agent that reports no breakdown shows the quiet line, never a zero', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { state: base('codex') });
    expect(within(section('Context')).getByText(/first reading arrives with the first reply/)).toBeInTheDocument();
    expect(within(section('Context')).queryByText(/0%/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'More' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Tool servers' })).toBeNull();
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
    expect(block).toHaveTextContent('5.0% used');
    expect(block.querySelector('[data-context-window]')).toHaveTextContent('50k / 1M');
    expect(within(block).queryByText(/Not reported/)).toBeNull();
    expect(block.querySelector('[data-context-estimate]')).toBeNull();
  });

  it('Context for an agent with no breakdown splits the total from the chat itself and marks it as an estimate', () => {
    const talk = [
      makeMessage({ id: 'u', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'x'.repeat(4000) }] as never }),
      makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'y'.repeat(8000) }] as never }),
      reading,
    ];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: geminiState(talk) });
    const block = section('Context');
    expect(block.querySelector('[data-context-estimate]')).toHaveTextContent('estimate');
    expect(block.querySelector('[data-bucket-row="yours"]')).toHaveTextContent('Your messages');
    expect(block.querySelector('[data-bucket-row="replies"]')).toHaveTextContent('Agent replies');
    expect(block.querySelector('[data-bucket-row="other"]')).toHaveTextContent('Everything else');
    expect(block.querySelector('[data-bucket-row="free"]')).toBeInTheDocument();
  });

  it('Context: "N% used" with used / window in mono at the label, ONE stacked bar, a row per plain-word bucket and the free space last', async () => {
    const ctx = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'context', usedTokens: 134_500, maxTokens: 1_000_000, percentage: 13.5 }] as never });
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: null, servers: [] }) as never,
      'session.contextMap': () => ({ sessionId: 's1', cli: 'claude', level: 'breakdown', takenAt: 1, usedTokens: 134_500, maxTokens: 1_000_000, slices: [
        { key: 'messages', tokens: 41_200 }, { key: 'rules', tokens: 25_000 }, { key: 'mcp', tokens: 19_500 }, { key: 'tools', tokens: 18_100 },
        { key: 'system', tokens: 20_000 }, { key: 'skills', tokens: 10_700 }, { key: 'buffer', tokens: 33_000 }, { key: 'free', tokens: 832_500 },
      ] }) as never,
    });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client, state: base('claude', { messages: { s1: [ctx] } }) });
    const block = section('Context');
    expect(await within(block).findByText('Memory and instructions')).toBeInTheDocument();
    expect(within(block).getByText('13% used')).toBeInTheDocument();
    expect(block.querySelector('[data-context-window]')).toHaveTextContent('134.5k / 1M');
    expect(block.querySelector('[data-context-estimate]')).toBeNull(); // reported by the agent: no tag
    const rows = [...block.querySelectorAll('[data-bucket-row]')].map((r) => r.getAttribute('data-bucket-row'));
    expect(rows).toEqual(['messages', 'memory', 'servers', 'tools', 'other', 'free']);
    expect(within(block).getByText('Free')).toBeInTheDocument();
    for (const name of ['Messages', 'Tool servers', 'Built-in tools', 'Everything else']) expect(within(block).getByText(name)).toBeInTheDocument();
    // ONE bar: its segments are the five used buckets (the free space is the empty track).
    expect(block.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect([...block.querySelectorAll('[data-bucket]')].map((s) => s.getAttribute('data-bucket'))).toEqual(['messages', 'memory', 'servers', 'tools', 'other']);
  });
  it('Context of an agent that reports only a total: the bar and "N% used", no rows and no explanation', () => {
    const ctx = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: Date.now(), parts: [{ type: 'context', usedTokens: 200_000, maxTokens: 1_000_000, percentage: 20 }] as never });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('codex', { messages: { s1: [ctx] } }) });
    const block = section('Context');
    expect(within(block).getByText('20% used')).toBeInTheDocument();
    expect(block.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect(block.querySelector('[data-bucket-row]')).toBeNull();
    expect(block.querySelectorAll('p')).toHaveLength(1);
  });

  it('is Context then Agents when nothing else was loaded, with no toolbar', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude') });
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Context', 'Agents']);
    expect(screen.queryByRole('button', { name: 'What the agent loaded' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('a chat with an agent run names that run by its count, and Agents appears once', () => {
    const msgs = [
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 'd', name: 'Agent', input: { description: 'Jira open items', subagent_type: 'Explore', prompt: 'p' } }] as never }),
      makeMessage({ id: 'task:d', sessionId: 's1', role: 'system', ts: 5, parts: [{ type: 'task', taskId: 'k-d', toolUseId: 'd', taskType: 'local_agent', description: 'Jira open items', status: 'completed', background: true, startedAt: 1_000, endedAt: 5_000, summary: 'Done. 12 open' }] as never }),
      makeMessage({ id: 'tool:d', sessionId: 's1', role: 'tool', ts: 9, parts: [{ type: 'tool_result', id: 'd', output: '12 open', isError: false }] as never }),
    ];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: base('claude', { messages: { s1: msgs } }) });
    const labels = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(labels.filter((l) => l === INFO_PAGE.sections.agents)).toHaveLength(1);
    expect(labels.filter((l) => l === 'Agents in this chat')).toHaveLength(0);
    expect(labels.some((l) => l?.startsWith('1 agent'))).toBe(true);
  });

  it('Context is one line: the share and the window in mono; the breakdown is under More', () => {
    const msgs = [makeMessage({ id: 'c', sessionId: 's1', role: 'assistant', parts: [{ type: 'context', usedTokens: 61_200, maxTokens: 272_000, percentage: 22.5 }] as never })];
    renderWithIdx(<ChatInfo sessionId="s1" />, { state: base('codex', { messages: { s1: msgs } }) });
    const ctx = section('Context');
    expect(within(ctx).getByText('23% used')).toBeInTheDocument();
    expect(within(ctx).getByText('61.2k / 272k')).toBeInTheDocument();
  });

  it('shows memory handed to the agent, lines added since the last message, what the agent loaded, and the timeline, in that order', async () => {
    const last = 1_000;
    const note = (id: string, text: string, sourceSessionId: string, createdAt: number) => ({
      id, text, scope: 'project' as const, projectId: 'p1', sourceSessionId, sourceMessageId: null, sourceTitle: null, sourceAgent: null,
      createdAt, updatedAt: createdAt, enabled: true, agents: 'all' as const, origin: 'remember' as const, kind: 'note' as const,
    });
    const client = createFakeHost({
      'memory.given': () => ({ at: 1, channel: 'preface', text: 'Prefer short diffs', itemIds: [], instructions: [], agent: 'claude' }),
      'memory.page': () => ({
        items: [note('n1', 'Use the warm palette', 's1', last + 10), note('old', 'Old line', 's1', last - 10), note('other', 'Other chat', 's2', last + 10)],
        instructions: [], imports: [], error: null,
      }),
      'mcp.status': () => ({ sessionId: 's1', servers: [{ name: 'github', status: 'connected', toolCount: 1 }] }),
      'session.cliLoaded': () => ({
        sessionId: 's1', cli: 'claude', takenAt: 1,
        groups: [
          { kind: 'memory', status: 'listed', items: [{ name: 'AGENTS.md' }] },
          { kind: 'skills', status: 'listed', items: [{ name: 'review' }] },
          { kind: 'hooks', status: 'listed', items: [{ name: 'skip-me' }] },
        ],
      }),
      'session.timeline': () => ({ sessionId: 's1', events: [{ ts: 5_000, kind: 'tool_failure', subject: 'Bash' }], truncated: false }),
    });
    const userMsg = makeMessage({ id: 'u', sessionId: 's1', role: 'user', ts: last, parts: [{ type: 'text', text: 'hi' }] as never });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client, state: base('claude', { messages: { s1: [userMsg] } }) });
    const memory = await screen.findByRole('region', { name: INFO_PAGE.sections.memory });
    expect(within(memory).getByText('Prefer short diffs')).toBeInTheDocument();
    expect(within(memory).getByText(INFO_PAGE.linesAdded(1))).toBeInTheDocument();
    expect(within(memory).getByText('Use the warm palette')).toBeInTheDocument();
    expect(within(memory).queryByText('Old line')).toBeNull();
    expect(within(memory).queryByText('Other chat')).toBeNull();
    const loaded = await screen.findByRole('region', { name: INFO_PAGE.sections.loaded });
    expect(within(loaded).getByText('AGENTS.md')).toBeInTheDocument();
    expect(within(loaded).getByText('review')).toBeInTheDocument();
    expect(within(loaded).getByText('github')).toBeInTheDocument();
    expect(within(loaded).queryByText('skip-me')).toBeNull();
    expect(await screen.findByText('Tool failed · Bash')).toBeInTheDocument();
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      INFO_PAGE.sections.context, INFO_PAGE.sections.agents, INFO_PAGE.sections.memory, INFO_PAGE.sections.loaded, INFO_PAGE.sections.timeline,
    ]);
    expect(screen.queryByRole('button', { name: 'What the agent loaded' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
  });
});
