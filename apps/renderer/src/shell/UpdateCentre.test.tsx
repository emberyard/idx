import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_CENTRE } from '#config';
import type { AgentUpdatesState } from '../host/rpc';
import type { UpdateStatus } from '../host/preload';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { UpdateCentreEngine } from './UpdateCentre';
import { UpdateButton } from './UpdateButton';
import { UpdateProgress } from './UpdateProgress';
import { ageText, centreView, highlightsOf, progressOf, resetCentre, setCentre, NO_AGENTS, centreState } from './updateCentreState';

const G = UPDATE_CENTRE.progress;
const row = (over: Partial<AgentUpdatesState['rows'][number]> = {}): AgentUpdatesState['rows'][number] => ({ id: 'opencode', name: 'OpenCode', installed: '1.19.6', available: '1.20.0', mode: 'auto', status: 'ready', command: 'opencode upgrade', ...over });
const agents = (rows: AgentUpdatesState['rows'], over: Partial<AgentUpdatesState> = {}): AgentUpdatesState => ({ rows, running: false, done: 0, total: 0, current: null, checkedAt: 1, ...over });
const READY: UpdateStatus = { state: 'ready', version: '0.9.2', notes: ['New chats start the way you left them.', 'Faster chat list.', 'Fixes for the message box.', 'Four', 'Five', 'Six', 'Seven'] };

describe('update centre: pure parts (IDX-1113)', () => {
  it('offers an update only for a ready app build or an agent IDX can update', () => {
    expect(centreView({ state: 'idle' }, NO_AGENTS).ready).toBe(false);
    expect(centreView({ state: 'ready', version: '1', skipped: true }, NO_AGENTS).ready).toBe(false);
    expect(centreView(READY, NO_AGENTS).ready).toBe(true);
    expect(centreView({ state: 'idle' }, agents([row()])).ready).toBe(true);
    expect(centreView({ state: 'idle' }, agents([row({ mode: 'manual', command: 'x', why: 'y' })])).ready).toBe(false);
    expect(centreView({ state: 'idle' }, agents([row({ status: 'updated' })])).ready).toBe(false);
  });
  it('shows five highlights and counts the rest', () => {
    expect(highlightsOf(READY.state === 'ready' ? READY.notes : undefined)).toEqual({ shown: ['New chats start the way you left them.', 'Faster chat list.', 'Fixes for the message box.', 'Four', 'Five'], more: 2 });
    expect(highlightsOf(undefined)).toEqual({ shown: [], more: 0 });
  });
  it('words an age plainly and says nothing when the time is unknown', () => {
    expect(ageText(undefined, 1000)).toBeUndefined();
    expect(ageText(0, 17 * 3_600_000)).toBe('17h ago');
    expect(ageText(0, 30_000)).toBe('just now');
    expect(ageText(0, 5 * 60_000)).toBe('5 min ago');
    expect(ageText(0, 72 * 3_600_000)).toBe('3 days ago');
  });
  it('picks the footer line: agents, waiting, failure, download', () => {
    const base = { phase: 'idle' as const, popover: false, dialog: false, ids: ['opencode'], withApp: false, agents: NO_AGENTS, agentsLoaded: true, updatedCount: 0 };
    expect(progressOf({ ...base, phase: 'agents', agents: agents([row({ status: 'updating' })], { running: true, done: 0, total: 2, current: 'OpenCode' }) }, { state: 'idle' })).toEqual({ kind: 'agents', name: 'OpenCode', done: 0, total: 2 });
    expect(progressOf({ ...base, phase: 'app-wait' }, READY)).toEqual({ kind: 'waiting' });
    expect(progressOf({ ...base, agents: agents([row({ status: 'failed', error: 'boom' })]) }, { state: 'idle' })).toMatchObject({ kind: 'failed' });
    expect(progressOf(base, { state: 'downloading', version: '0.9.3', percent: 40 })).toEqual({ kind: 'downloading', version: '0.9.3', percent: 40 });
    expect(progressOf(base, { state: 'idle' })).toBeNull();
  });
});

function setup(initial: UpdateStatus, hostAgents: AgentUpdatesState, working = false) {
  const p = preloadMock();
  let push: (s: UpdateStatus) => void = () => {};
  vi.mocked(p.update.getStatus).mockResolvedValue(initial);
  vi.mocked(p.update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
  const host = createFakeHost({ 'agentUpdates.get': () => hostAgents });
  host.handlers['agentUpdates.run'] = vi.fn(async () => agents(hostAgents.rows.map((r) => ({ ...r, status: 'updating' as const })), { running: true, done: 0, total: hostAgents.rows.length, current: hostAgents.rows[0]!.name }));
  const ui = renderWithIdx(<><UpdateCentreEngine /><UpdateButton /><UpdateProgress /></>, { client: host, ...(working ? { state: { sessions: { s1: { id: 's1', status: 'working' } as never } } } : {}) });
  return { p, host, ui, push: (s: UpdateStatus) => act(() => { push(s); }) };
}

describe('update centre: screens (IDX-1113)', () => {
  beforeEach(() => resetCentre());
  afterEach(() => resetCentre());

  it('shows no button while nothing is ready', async () => {
    setup({ state: 'none', version: '0.9.1' }, NO_AGENTS);
    await act(async () => {});
    expect(screen.queryByTestId('update-centre-button')).toBeNull();
  });

  it('the button opens "Update ready" with the version, five highlights and "Plus N more fixes"', async () => {
    setup(READY, NO_AGENTS);
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    expect(within(pop).getByText('0.9.2')).toBeTruthy();
    expect(within(pop).getAllByRole('listitem')).toHaveLength(5);
    expect(within(pop).getByText(UPDATE_CENTRE.popover.more(2))).toBeTruthy();
  });

  it('Update opens one dialog: the app ("restarts last") and each agent, installed and available', async () => {
    setup(READY, agents([row(), row({ id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0', mode: 'manual', why: 'It was installed in a way IDX does not update.', command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    await userEvent.click(within(await screen.findByTestId('update-centre-popover')).getByRole('button', { name: 'Update' }));
    const dlg = await screen.findByTestId('update-centre-dialog');
    expect(within(dlg).getByText('Restarts last')).toBeTruthy();
    expect(within(dlg).getByText('1.19.6')).toBeTruthy();
    expect(within(dlg).getByText('1.20.0')).toBeTruthy();
    expect(within(dlg).getByText(/Update it yourself: curl -fsSL/)).toBeTruthy();
  });

  it('confirming runs the agents first, shows "Updating OpenCode · 0 of 1 updated", and keeps the app for last', async () => {
    const { p, host } = setup(READY, agents([row()]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    await userEvent.click(within(await screen.findByTestId('update-centre-popover')).getByRole('button', { name: 'Update' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: UPDATE_CENTRE.dialog.title })).getByRole('button', { name: 'Update' }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
    expect(await screen.findByText(G.updating('OpenCode', 0, 1))).toBeTruthy();
    expect(p.update.install).not.toHaveBeenCalled();
    // the host finishes: the agents are done, no chat works, the app restarts
    await act(async () => { setCentre({ agents: agents([row({ status: 'updated', installed: '1.20.0' })], { running: false, done: 1, total: 1 }) }); });
    expect(p.update.install).toHaveBeenCalledOnce();
  });

  it('with a chat working the app says "Restart when idle" and restarts only when the chat stops', async () => {
    const { p, ui } = setup(READY, NO_AGENTS, true);
    await act(async () => {});
    await act(async () => { setCentre({ phase: 'app-wait', withApp: true }); });
    expect(await screen.findByText(G.waitingIdle)).toBeTruthy();
    expect(p.update.install).not.toHaveBeenCalled();
    await act(async () => { ui.store.setState({ sessions: {} }); });
    expect(p.update.install).toHaveBeenCalledOnce();
  });

  it('a failed agent says what failed in plain words, with Try again that runs just that agent', async () => {
    const { host } = setup({ state: 'idle' }, agents([row({ status: 'failed', error: 'it took too long and was stopped' })]));
    expect(await screen.findByText(G.failed('OpenCode', 'it took too long and was stopped'))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: G.retry }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
    expect(centreState().phase).toBe('agents');
  });
});
