import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LEAD } from '@idx/protocol/config-lead';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AGENT_RUNS, CHAT_INFO } from '#config';
import { AgentsPane } from '../agentruns/AgentsPane';

const NOW = Date.now();
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const row = (n: number, patch: Partial<OrchRow> = {}): OrchRow => ({
  childId: U(n), mainId: U(0), task: `Task ${n}`, cli: 'claude', profileId: 'acc1', model: null, state: 'working', createdAt: NOW - n * 1000, startedAt: NOW - 90_000, finishedAt: null, lastLine: '', ...patch,
});
const state = {
  activeSessionByProject: { p1: U(0) },
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'app' }) },
  sessions: { [U(0)]: makeSession({ id: U(0), projectId: 'p1', title: 'Main', kind: 'claude' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Work', provider: 'claude' })],
};
const board = (patch: Partial<OrchBoard> = {}): OrchBoard => ({ mainId: U(0), perMain: 4, rows: [], tokens: null, leadOn: true, via: 'tools', cannot: null, child: false, ...patch });

describe('agents view workers', () => {
  /** The switch is a row of the Work tab's own ... menu (IDX-1600). */
  const openMenu = async (user: ReturnType<typeof renderWithIdx>['user']) => { await user.click(await screen.findByRole('button', { name: 'Work options' })); };

  it('has the switch in the tab menu and says nothing when there are no workers', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board(), });
    const { user } = renderWithIdx(<AgentsPane projectId="p1" />, { client, state: state as never });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'orchestration.board')).toBe(true));
    await openMenu(user);
    expect(await screen.findByRole('menuitemcheckbox', { name: LEAD.switchLabel })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('lead-cannot')).toBeNull();
    expect(screen.queryByTestId('lead-hand')).toBeNull();
    expect(screen.queryByText(LEAD.empty)).toBeNull();
    expect(screen.queryByTestId('lead-workers')).toBeNull();
  });

  it('says why this agent cannot start workers, and the switch still turns that on', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board({ leadOn: false, via: 'hand', cannot: LEAD.cannotCodex }),
      'orchestration.setLead': (p) => ({ on: (p as { on: boolean }).on }),
    });
    const { user } = renderWithIdx(<AgentsPane projectId="p1" />, { client, state: state as never });
    expect(await screen.findByTestId('lead-cannot')).toHaveTextContent(LEAD.cannotCodex);
    await openMenu(user);
    const sw = await screen.findByRole('menuitemcheckbox', { name: LEAD.switchLabel });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await user.click(sw);
    expect(client.calls.find((c) => c.method === 'orchestration.setLead')?.params).toEqual({ mainId: U(0), on: true });
  });

  it('steers, stops, re-runs and brings in from the row', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board({ rows: [
        row(1, { state: 'working', doing: 'Reading src/a.ts', sessionId: U(1) }),
        row(2, { state: 'done', finishedAt: NOW, sessionId: U(2), result: { outcome: 'done', text: 'ok', filesChanged: 1, finishedAt: NOW, branch: 'idx/a' } }),
      ] }),
      'orchestration.note': () => ({ ok: true as const }),
      'orchestration.stop': () => ({ ok: true as const }),
      'orchestration.stopAll': () => ({ ok: true as const }),
      'orchestration.rerun': () => ({ status: 'started' as const, row: row(3) }),
      'orchestration.bringIn': () => ({ ok: true as const, branch: 'idx/a', files: ['a.ts'], alreadyIn: false, copyRemoved: true, message: 'Brought in 1 file.' }),
    });
    const { user } = renderWithIdx(<AgentsPane projectId="p1" />, { client, state: state as never });
    expect(await screen.findByText(/Reading src\/a\.ts/)).toBeInTheDocument();
    const working = document.querySelector('[data-worker-row="' + U(1) + '"]')!;
    await user.click(working.querySelector('[data-worker-steer]')!);
    await user.type(screen.getByPlaceholderText(LEAD.notePlaceholder), 'check the edge');
    await user.click(screen.getByRole('button', { name: LEAD.sendNote }));
    expect(client.calls.find((c) => c.method === 'orchestration.note')?.params).toEqual({ childId: U(1), text: 'check the edge' });
    await user.click(document.querySelector('[data-worker-stop]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.stop')?.params).toEqual({ childId: U(1) });
    await openMenu(user);
    await user.click(await screen.findByRole('menuitem', { name: 'Stop all helpers' }));
    await user.click(within(screen.getByRole('group', { name: /Stop the 1/ })).getByRole('button', { name: 'Stop' }));
    expect(client.calls.find((c) => c.method === 'orchestration.stopAll')?.params).toEqual({ mainId: U(0) });
    await user.click(document.querySelector('[data-worker-rerun]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.rerun')?.params).toEqual({ childId: U(2) });
    await user.click(document.querySelector('[data-worker-bring]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.bringIn')?.params).toEqual({ childId: U(2) });
  });

  it('hides on a worker chat, and shows the same rows once the board loads', async () => {
    const hidden = createFakeHost({ 'orchestration.board': () => board({ child: true, rows: [row(1)] }) });
    const { unmount, user } = renderWithIdx(<AgentsPane projectId="p1" />, { client: hidden, state: state as never });
    await waitFor(() => expect(hidden.calls.some((c) => c.method === 'orchestration.board')).toBe(true));
    await openMenu(user);
    expect(screen.queryByRole('menuitemcheckbox', { name: LEAD.switchLabel })).toBeNull();
    expect(screen.queryByTestId('worker-row')).toBeNull();
    unmount();
    const client = createFakeHost({ 'orchestration.board': () => board({ rows: [row(1, { doing: 'Editing b.ts' })] }) });
    renderWithIdx(<AgentsPane projectId="p1" />, { client, state: state as never });
    expect(await screen.findByTestId('worker-row')).toHaveTextContent('Editing b.ts');
  });

  it('IDX-1574: the Agents tab counts what runs (working, waiting, queued); finished workers fold away', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board({ rows: [row(1, { sessionId: U(1) }), row(2, { state: 'done', sessionId: U(2) }), row(3, { state: 'failed', sessionId: U(3) }), row(4, { state: 'queued' })] }) });
    renderWithIdx(<AgentsPane projectId="p1" />, { client, state: { ...state, activeSessionByProject: { p1: U(0) } } as never });
    await waitFor(() => expect(screen.getAllByTestId('worker-row')).toHaveLength(4));
    expect(document.querySelector('[data-agents-tab="all"]')).toHaveAttribute('data-agents-count', '2');
    expect(document.querySelector('[data-agents-tab="all"]')).toHaveTextContent(AGENT_RUNS.pane.all(2));
    expect(document.querySelector('[data-bg-finished]')).toHaveAttribute('data-bg-finished', '2');
    expect(document.querySelector('[data-info-background]')).toHaveTextContent('2 helpers working');
    expect(screen.queryByText(CHAT_INFO.work.none)).toBeNull();
  });
  it('IDX-1329: with no agents and no workers the Agents pane says so once', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board() });
    renderWithIdx(<AgentsPane projectId="p1" />, { client, state: { ...state, activeSessionByProject: { p1: U(0) } } as never });
    expect(await screen.findByText(CHAT_INFO.work.none)).toBeInTheDocument();
    expect(document.querySelector('[data-agents-tab="all"]')).toHaveAttribute('data-agents-count', '0');
  });
});

describe('IDX-1408: workers and sub-agents are one list, one scroll column', () => {
  it('the workers and the reply\'s agents sit in the same list, with no scroll box of their own', async () => {
    const reply = [
      { id: 'u1', sessionId: U(0), role: 'user', ts: 1, parts: [{ type: 'text', text: 'go' }] },
      { id: 'a1', sessionId: U(0), role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 'w', name: 'Agent', input: { description: 'Open bugs', subagent_type: 'Explore', prompt: 'p' } }] },
      { id: 'task:w', sessionId: U(0), role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-w', toolUseId: 'w', taskType: 'local_agent', description: 'Open bugs', status: 'running', background: true, startedAt: 1_000 }] },
    ];
    const client = createFakeHost({ 'orchestration.board': () => board({ rows: [1, 2, 3, 4, 5].map((n) => row(n, { sessionId: U(n), doing: `Step ${n}` })) }) });
    renderWithIdx(<AgentsPane projectId="p1" />, { client, state: { ...state, activeSessionByProject: { p1: U(0) }, messages: { [U(0)]: reply }, messagesLoad: { [U(0)]: { status: 'ready', error: null } } } as never });
    await waitFor(() => expect(screen.getAllByTestId('worker-row')).toHaveLength(5));
    const all = document.querySelector('[data-bg-region]')!;
    expect(all.querySelectorAll('[data-roster-row]')).toHaveLength(6);
    expect(all.querySelector('[role="list"]')!.className).not.toMatch(/overflow-y-auto|min-h-0/);
  });
});
