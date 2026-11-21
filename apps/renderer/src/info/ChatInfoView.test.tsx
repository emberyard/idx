import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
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

describe('Details column (ticket 1265)', () => {
  it('a CLI that reports no breakdown or tool servers says so in words, never zeros', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { state: base('codex') });
    // Context starts folded to one line; open it to read the note.
    await user.click(within(section('Context')).getByRole('button', { name: /Context/ }));
    expect(within(section('Context')).getByText(/first reading arrives with the first reply/)).toBeInTheDocument();
    expect(within(section('Tool servers')).getByText('Not reported by Codex.')).toBeInTheDocument();
    expect(within(section('Context')).queryByText(/0%/)).toBeNull();
  });

  it('leads with what the chat waits for, and lists results before the other changed files', () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [
      { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/r/research/report.html', content: 'x' } },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/r/src/a.ts', old_string: 'a', new_string: 'b' } },
      { type: 'tool_result', id: 't2', output: 'ok', isError: false },
    ] as never })];
    const permission = makePermission({ id: 'p', sessionId: 's1', tool: 'Bash', input: { command: 'ls' } });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never }), state: base('claude', { messages: { s1: msgs }, permissions: { s1: [permission] } }) });
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(regions.slice(0, 3)).toEqual(['Waiting for', 'Limits', 'Outputs']);
    expect(within(section('Waiting for')).getAllByText('You: 1 question or approval').length).toBeGreaterThan(0);
    const outputs = section('Outputs');
    expect(within(outputs).getByText('report.html')).toBeInTheDocument();
    expect(within(outputs).getByText('Changed files')).toBeInTheDocument();
  });

  it('Context starts folded to one line with the share and the window', async () => {
    const msgs = [makeMessage({ id: 'c', sessionId: 's1', role: 'assistant', parts: [{ type: 'context', usedTokens: 61_200, maxTokens: 272_000, percentage: 22.5 }] as never })];
    renderWithIdx(<ChatInfo sessionId="s1" />, { state: base('codex', { messages: { s1: msgs } }) });
    const ctx = section('Context');
    expect(within(ctx).getByText('23% used · 61.2k of 272k')).toBeInTheDocument();
    expect(within(ctx).queryByText(/reports how full the window is/)).toBeNull();
  });

  it('nothing waiting: no Waiting for section at all', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never }), state: base('claude') });
    expect(screen.queryByRole('region', { name: 'Waiting for' })).toBeNull();
    expect(within(section('Tool servers')).getByText('Start the chat to see its tool servers.')).toBeInTheDocument();
  });

  // ticket 1274 (real-app sweep 17): "Used in this chat › Tool servers 2" sat above "Start the chat to see its tool servers".
  it('a chat that is not running names the tool servers it used, instead of contradicting the count above', async () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [
      { type: 'tool_use', id: 't1', name: 'mcp__github__search_issues', input: {} }, { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'tool_use', id: 't2', name: 'mcp__linear__list_issues', input: {} }, { type: 'tool_result', id: 't2', output: 'ok', isError: false },
    ] as never })];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never }), state: base('claude', { messages: { s1: msgs } }) });
    const servers = section('Tool servers');
    expect(await within(servers).findByText('github')).toBeInTheDocument();
    expect(within(servers).getByText('linear')).toBeInTheDocument();
    expect(within(servers).getByText(/These 2 were used in this chat/)).toBeInTheDocument();
    expect(within(servers).queryByText('Start the chat to see its tool servers.')).toBeNull();
  });

  it('usage rows use plain words (no "input, cache included" jargon)', () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [{ type: 'usage', inputTokens: 12_400_000, outputTokens: 9_600, durationMs: 1000, costUsd: 4.64, totalCostUsd: 4.64, totalTokens: 12_409_600 }] as never })];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never }), state: base('claude', { messages: { s1: msgs } }) });
    const limits = section('Limits');
    expect(within(limits).queryByText(/cache included|\(output\)/)).toBeNull();
    expect(within(limits).getByText('Read')).toBeInTheDocument();
    expect(within(limits).getByText('Written')).toBeInTheDocument();
    // One account: no "Every account" button, no "No limits reported".
    expect(within(limits).queryByRole('button', { name: 'Every account' })).toBeNull();
    expect(within(limits).queryByText(/No limits reported/)).toBeNull();
  });

  it('a chat that used servers the host does not list names them, never "No tool servers" under a count', async () => {
    const msgs = [makeMessage({ id: 'm', sessionId: 's1', role: 'assistant', parts: [
      { type: 'tool_use', id: 't1', name: 'mcp__github__search_issues', input: {} }, { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'tool_use', id: 't2', name: 'mcp__linear__list_issues', input: {} }, { type: 'tool_result', id: 't2', output: 'ok', isError: false },
    ] as never })];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: createFakeHost({ 'mcp.status': () => ({ sessionId: 's1', servers: [] }) as never }), state: base('claude', { messages: { s1: msgs } }) });
    const servers = section('Tool servers');
    expect(await within(servers).findByText('github')).toBeInTheDocument();
    expect(within(servers).queryByText('No tool servers in this chat.')).toBeNull();
  });
});
