import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useWorkOpen } from '../agentruns/agentsMemory';
import type { Message, OrchBoard, OrchRow } from '../host/rpc';
import { useAccountMeta } from '../accounts/meta';
import { detailsMemory } from '../details/detailsMemory';
import { usePrefs } from '../theme/prefs';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatInfo } from './ChatInfoView';
import { resetInfoTab, useInfoTab } from './infoTab';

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
const idle = { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov', profileId: 'acc1' }) } };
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


beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } resetInfoTab(); usePrefs.getState().update({ infoTabOrder: [], infoTabHidden: [] }); useAccountMeta.setState({ usage: {}, details: {} }); useWorkOpen.setState({ byChat: {} }); });

/** The reply, plus two more files the chat wrote itself (five made in all: more than the three rows shown). */
const more = (): Message[] => [...reply(),
  makeMessage({ id: 'a2', role: 'assistant', ts: 6, parts: [
    { type: 'tool_use', id: 'm1', name: 'Write', input: { file_path: '/Users/r/site/src/a.ts', content: 'x' } },
    { type: 'tool_use', id: 'm2', name: 'Write', input: { file_path: '/Users/r/site/src/b.ts', content: 'x' } },
  ] as never }),
  makeMessage({ id: 'a2-r', role: 'tool', ts: 7000, parts: [{ type: 'tool_result', id: 'm1', output: 'ok', isError: false }, { type: 'tool_result', id: 'm2', output: 'ok', isError: false }] as never }),
];

const part = (id: string) => document.querySelector(`[data-overview-part="${id}"]`);

describe('ticket 1725: Overview', () => {
  it('opens first, lists what the chat made, its helpers with counts; no zero is printed', async () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base(more()) });
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    const made = part('made')!;
    expect(made.querySelectorAll('[data-overview-output]').length).toBe(3);
    expect(made.querySelector('[data-overview-more="outputs"]')).not.toBeNull();
    const helpers = part('helpers')!;
    const counts = helpers.querySelector('[data-overview-counts]')!.textContent!;
    expect(counts).toMatch(/1 running/);
    expect(counts).toMatch(/2 done/);
    expect(counts).toMatch(/1 background task\b/);
    expect(counts).not.toMatch(/failed|\b0\b/);
    expect(part('chats')).toBeNull();
  });

  it('a made file opens in Details; a helper row opens its row in Work; Show all lists every file in place', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base(more()) });
    await user.click(document.querySelector('[data-overview-more="outputs"]')!);
    expect(document.querySelectorAll('[data-overview-output]').length).toBe(5);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await user.click(document.querySelector('[data-overview-output]')!);
    expect(detailsMemory.get('s1').active?.kind).toBe('file');
    const helper = document.querySelector('[data-overview-helper]') as HTMLElement;
    const key = helper.getAttribute('data-overview-helper')!;
    await user.click(helper);
    expect(useInfoTab.getState().tab).toBe('work');
    expect(useWorkOpen.getState().byChat['s1']).toBe(key);
  });

  it('Chats it started lists the workers of a chat that leads them, each opening its chat', async () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host([row(1, 'working', { sessionId: 'w1' }), row(2, 'done', { sessionId: 'w2' })]), state: base() });
    await waitFor(() => expect(part('chats')).not.toBeNull());
    expect(part('chats')!.querySelectorAll('[data-overview-chat]').length).toBe(2);
  });

  it('does not take focus when it appears', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base() });
    expect(screen.getByTestId('chat-info').contains(document.activeElement) && document.activeElement !== document.body).toBe(false);
  });

  it('a part with nothing in it is left out; a quiet chat shows one plain line, and the tab keeps no host call of its own', () => {
    const calls: string[] = [];
    const client = createFakeHost({ 'orchestration.board': () => { calls.push('board'); return board([]); } } as never);
    renderWithIdx(<ChatInfo sessionId="s1" />, { client, state: base([makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('hi')] })], idle) });
    expect(screen.getByTestId('info-overview-empty')).toBeInTheDocument();
    expect(part('made')).toBeNull();
    expect(part('chats')).toBeNull();
    expect(part('helpers')).toBeNull();
    expect(calls.every((c) => c === 'board')).toBe(true);
  });

  it('a failed helper is counted as failed', async () => {
    const msgs: Message[] = [
      makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('go')] }),
      makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 'f', name: 'Agent', input: { description: 'Broken audit', subagent_type: 'Explore', prompt: 'p' } }] as never }),
      makeMessage({ id: 'task:f', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-f', toolUseId: 'f', taskType: 'local_agent', description: 'Broken audit', status: 'failed', background: true, startedAt: NOW - 9 * MIN, endedAt: NOW - 8 * MIN }] as never }),
    ];
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base(msgs) });
    expect(part('helpers')!.querySelector('[data-overview-counts]')!.textContent).toMatch(/1 failed/);
  });

  it('ticket 1871: a working chat with nothing made yet shows its step, never "nothing running"', () => {
    const run = makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'pnpm test', description: 'Run the layout checks' } }] as never });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: base([makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('go')] }), run]) });
    expect(screen.queryByTestId('info-overview-empty')).toBeNull();
    expect(screen.getByTestId('info-overview-now')).toHaveTextContent(/layout checks/i);
  });
});
