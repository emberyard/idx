import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_UPDATES, UPDATE_CENTRE, UPDATE_READY } from '#config';
import type { AgentUpdatesState } from '../host/rpc';
import type { UpdateStatus } from '../host/preload';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { UpdateCentreEngine } from './UpdateCentre';
import { UpdateButton } from './UpdateButton';
import { UpdateProgress } from './UpdateProgress';
import { RestartSheet } from './RestartSheet';
import { resetRestartSheet } from './restartSheetState';
import { ageText, agentName, centreView, highlightsOf, itemsOf, pickedOf, progressOf, resetCentre, setCentre, updateLabel, NO_AGENTS, centreState } from './updateCentreState';

const G = UPDATE_CENTRE.progress;
const row = (over: Partial<AgentUpdatesState['rows'][number]> = {}): AgentUpdatesState['rows'][number] => ({ id: 'opencode', name: 'OpenCode', installed: '1.19.6', available: '1.20.0', mode: 'auto', status: 'ready', command: 'opencode upgrade', ...over });
const agents = (rows: AgentUpdatesState['rows'], over: Partial<AgentUpdatesState> = {}): AgentUpdatesState => ({ rows, running: false, done: 0, total: 0, current: null, checkedAt: 1, ...over });
const READY: UpdateStatus = { state: 'ready', version: '0.9.2', notes: ['New chats start the way you left them.', 'Faster chat list.', 'Fixes for the message box.', 'Four', 'Five', 'Six', 'Seven'] };

const fresh = () => ({ phase: 'idle' as const, popover: false, dialog: false, ids: [], withApp: false, agents: NO_AGENTS, agentsLoaded: true, updatedCount: 0, unticked: [] as string[] });

describe('update centre: pure parts (IDX-1113)', () => {
  it('lists the app first, then the agents A to Z, and never says CLI', () => {
    const view = centreView(READY, agents([row({ id: 'opencode' }), row({ id: 'gemini', name: 'Gemini CLI', installed: '0.68.0', available: '0.70.0' }), row({ id: 'claude', name: 'Claude Code', installed: '2.1.322', available: '2.1.330' })]));
    const items = itemsOf(view, fresh(), '0.9.1');
    expect(items.map((i) => i.name)).toEqual(['IDX', 'Claude Code', 'Gemini', 'OpenCode']);
    expect(items[0]).toMatchObject({ kind: 'app', installed: '0.9.1', available: '0.9.2' });
    expect(agentName('Gemini CLI')).toBe('Gemini');
  });
  it('IDX-1363: a Nightly Restart that did not install marks the app row failed with the reason, until a run starts', () => {
    const why = 'Nightly did not close within 30 s, so nothing was changed.';
    const view = centreView({ state: 'ready', version: 'Nightly abc', applyError: why, failedAt: 1 }, agents([]));
    expect(itemsOf(view, fresh(), '0.9.1')[0]).toMatchObject({ kind: 'app', state: 'failed', error: why });
    expect(itemsOf(view, { ...fresh(), phase: 'restarting', withApp: true }, '0.9.1')[0]).toMatchObject({ state: 'updating', error: undefined });
  });
  it('IDX-1363: the failed app row says why and Try again asks main to restart again', async () => {
    const p = preloadMock();
    const why = 'Nightly did not close within 30 s, so nothing was changed.';
    vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version: 'Nightly abc', applyError: why, failedAt: 1 });
    vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
    renderWithIdx(<><UpdateCentreEngine /><UpdateButton /><RestartSheet /></>, { client: createFakeHost({ 'agentUpdates.get': () => agents([]) } as never) });
    await act(async () => {});
    act(() => { setCentre({ popover: true }); });
    expect((await screen.findByTestId('update-centre-app-reason')).textContent).toBe(why);
    await userEvent.click(screen.getByRole('button', { name: UPDATE_CENTRE.popover.tryAgain }));
    await waitFor(() => expect(p.update.install).toHaveBeenCalledTimes(1)); // the sheet asked the host (nobody running) and installed
    expect(p.update.install).toHaveBeenCalledWith({ confirmed: true });
  });
  it('counts only what IDX can update and not what the person unticked', () => {
    const view = centreView(READY, agents([row(), row({ id: 'codex', name: 'Codex', mode: 'manual', command: 'x', why: 'y' })]));
    const items = itemsOf(view, fresh(), '0.9.1');
    expect(pickedOf(items, [])).toMatchObject({ ids: ['opencode'], withApp: true, count: 2, total: 2 });
    expect(pickedOf(items, ['app'])).toMatchObject({ ids: ['opencode'], withApp: false, count: 1 });
    expect(updateLabel(2, 2)).toBe('Update all');
    expect(updateLabel(1, 1)).toBe('Update');
    expect(updateLabel(1, 3)).toBe('Update 1');
  });
  it('keeps the rows of a run, also the finished ones', () => {
    const view = centreView({ state: 'idle' }, agents([row({ status: 'updated' }), row({ id: 'codex', name: 'Codex', status: 'updating' })]));
    const items = itemsOf(view, { ...fresh(), phase: 'agents', ids: ['opencode', 'codex'] , agents: agents([row({ status: 'updated' }), row({ id: 'codex', name: 'Codex', status: 'updating' })], { running: true }) }, undefined);
    expect(items.map((i) => [i.name, i.state])).toEqual([['Codex', 'updating'], ['OpenCode', 'updated']]);
  });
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
    const base = { phase: 'idle' as const, popover: false, dialog: false, ids: ['opencode'], withApp: false, agents: NO_AGENTS, agentsLoaded: true, updatedCount: 0, unticked: [] };
    expect(progressOf({ ...base, phase: 'agents', agents: agents([row({ status: 'updating' })], { running: true, done: 0, total: 2, current: 'OpenCode' }) }, { state: 'idle' })).toEqual({ kind: 'agents', name: 'OpenCode', done: 0, total: 2 });
    // IDX-1597: waiting for an idle moment is the update card (title, reason, buttons), not a footer line.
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
  const ui = renderWithIdx(<><UpdateCentreEngine /><UpdateButton /><UpdateProgress /><RestartSheet /></>, { client: host, ...(working ? { state: { sessions: { s1: { id: 's1', status: 'working' } as never } } } : {}) });
  return { p, host, ui, push: (s: UpdateStatus) => act(() => { push(s); }) };
}

describe('update centre: screens (IDX-1113)', () => {
  beforeEach(() => { resetCentre(); resetRestartSheet(); });
  afterEach(() => { resetCentre(); resetRestartSheet(); });

  it('shows no button while nothing is ready', async () => {
    setup({ state: 'none', version: '0.9.1' }, NO_AGENTS);
    await act(async () => {});
    expect(screen.queryByTestId('update-centre-button')).toBeNull();
  });

  it('the button opens one short list: the count, a row per update with versions, five lines under "What\'s new"', async () => {
    setup(READY, agents([row(), row({ id: 'gemini', name: 'Gemini CLI', installed: '0.68.0', available: '0.70.0' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    expect(within(pop).getByText('Updates')).toBeTruthy();
    expect(within(pop).getByText('3')).toBeTruthy();
    const rows = within(pop).getAllByRole('listitem').filter((li) => li.hasAttribute('data-update-row'));
    expect(rows.map((r) => r.getAttribute('data-update-row'))).toEqual(['app', 'gemini', 'opencode']);
    expect(within(rows[1]!).getByText('0.68.0 → 0.70.0')).toBeTruthy();
    expect(within(pop).getByText('Gemini')).toBeTruthy();
    expect(pop.textContent).not.toMatch(/\bCLI\b/);
    expect(within(pop).getByText('Chats keep working. The app restarts last.')).toBeTruthy();
    await userEvent.click(within(pop).getByRole('button', { name: "What's new" }));
    expect(within(await screen.findByTestId('update-centre-notes')).getAllByRole('listitem')).toHaveLength(5);
  });

  it('with no app update: no fold, and the footer says only "Chats keep working."', async () => {
    setup({ state: 'idle' }, agents([row()]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    expect(within(pop).queryByRole('button', { name: "What's new" })).toBeNull();
    expect(within(pop).getByText('Chats keep working.')).toBeTruthy();
    expect(within(pop).getByRole('button', { name: 'Update' })).toBeTruthy();
  });

  it('a row without versions says "newer version"', async () => {
    setup({ state: 'idle' }, agents([row({ installed: '' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    expect(within(await screen.findByTestId('update-centre-popover')).getByText('newer version')).toBeTruthy();
  });

  it('only agents: the button starts the update at once, no dialog, and the rows stay with "Updating…"', async () => {
    const { host } = setup({ state: 'idle' }, agents([row(), row({ id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    await userEvent.click(within(pop).getByRole('button', { name: 'Update all' }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['codex', 'opencode'] });
    expect(screen.queryByTestId('update-centre-dialog')).toBeNull();
    expect(within(await screen.findByTestId('update-centre-popover')).getByRole('button', { name: 'Updating…' })).toBeDisabled();
    expect(within(screen.getByTestId('update-centre-popover')).getAllByRole('listitem').filter((li) => li.hasAttribute('data-update-row'))).toHaveLength(2);
  });

  it('one agent can be left out: the button follows the ticked count and only that agent runs', async () => {
    const { host } = setup({ state: 'idle' }, agents([row(), row({ id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    await userEvent.click(within(pop).getByRole('checkbox', { name: 'Update Codex' }));
    await userEvent.click(within(pop).getByRole('button', { name: 'Update 1' }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
  });

  it('an agent IDX does not update shows "Run it yourself", copies its command, and is not counted', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    setup({ state: 'idle' }, agents([row(), row({ id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0', mode: 'manual', why: 'y', command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    expect(within(pop).queryByRole('checkbox', { name: 'Update Codex' })).toBeNull();
    expect(within(pop).getByRole('button', { name: 'Update' })).toBeTruthy();
    await user.click(within(pop).getByRole('button', { name: 'Run it yourself' }));
    expect(writeText).toHaveBeenCalledWith('curl -fsSL https://chatgpt.com/codex/install.sh | sh');
  });

  it('IDX-1706: a new major version is marked, updated with one click, and an updated one offers Undo', async () => {
    const user = userEvent.setup();
    const major = row({ installed: '1.19.6', available: '2.5.1', command: 'opencode upgrade --major', major: true });
    const { host } = setup({ state: 'idle' }, agents([major]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    expect(within(pop).getByTestId('update-centre-major')).toHaveTextContent(AGENT_UPDATES.major.badge);
    await user.click(within(pop).getByRole('button', { name: 'Update' }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
    const done = agents([{ ...major, status: 'updated', installed: '2.5.1', undoable: true }], { running: false });
    act(() => { setCentre({ agents: done, phase: 'done', ids: ['opencode'] }); });
    host.handlers['agentUpdates.undo'] = vi.fn(async () => agents([major]));
    await user.click(await within(pop).findByTestId('update-centre-undo'));
    expect(host.handlers['agentUpdates.undo']).toHaveBeenCalledWith({ id: 'opencode' });
  });

  it('Esc closes the popover and the arrows move between the rows', async () => {
    setup({ state: 'idle' }, agents([row(), row({ id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(within(pop).getByRole('checkbox', { name: 'Update Codex' }));
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(within(pop).getByRole('checkbox', { name: 'Update OpenCode' }));
    await userEvent.keyboard('{Escape}');
    expect(centreState().popover).toBe(false);
  });

  it('with the app updating there is one dialog: it says why, lists only the ticked rows, and confirming runs agents then app', async () => {
    const { p, host } = setup(READY, agents([row(), row({ id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0' })]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    const pop = await screen.findByTestId('update-centre-popover');
    await userEvent.click(within(pop).getByRole('checkbox', { name: 'Update Codex' }));
    await userEvent.click(within(pop).getByRole('button', { name: 'Update 2' }));
    const dlg = await screen.findByRole('dialog', { name: UPDATE_CENTRE.dialog.title });
    expect(UPDATE_CENTRE.dialog.title).toBe('Update and restart?');
    expect(within(dlg).getByText(UPDATE_CENTRE.dialog.lead)).toBeTruthy();
    expect(within(dlg).getByText('1.19.6 → 1.20.0')).toBeTruthy();
    expect(within(dlg).queryByText('Codex')).toBeNull();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Update' }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
    expect(p.update.install).not.toHaveBeenCalled();
  });

  it('confirming runs the agents first, shows "Updating OpenCode · 0 of 1 updated", and keeps the app for last', async () => {
    const { p, host } = setup(READY, agents([row()]));
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_CENTRE.button }));
    await userEvent.click(within(await screen.findByTestId('update-centre-popover')).getByRole('button', { name: 'Update all' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: UPDATE_CENTRE.dialog.title })).getByRole('button', { name: 'Update' }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
    expect(await screen.findByText(G.updating('OpenCode', 0, 1))).toBeTruthy();
    expect(p.update.install).not.toHaveBeenCalled();
    // the host finishes: the agents are done, no chat works, the app restarts
    await act(async () => { setCentre({ agents: agents([row({ status: 'updated', installed: '1.20.0' })], { running: false, done: 1, total: 1 }) }); });
    await waitFor(() => expect(p.update.install).toHaveBeenCalledOnce());
  });

  it('IDX-1597: with a chat working the card says Update ready and why it waits, and restarts only when the chat stops', async () => {
    const { p, ui } = setup(READY, NO_AGENTS, true);
    await act(async () => {});
    await act(async () => { setCentre({ phase: 'app-wait', withApp: true }); });
    expect(await screen.findByTestId('update-ready-title')).toHaveTextContent(UPDATE_READY.title('0.9.2'));
    expect(screen.getByTestId('update-ready-reason')).toHaveTextContent('Waiting for 1 chat to finish.');
    expect(screen.queryByText('Updating…')).toBeNull();
    expect(p.update.install).not.toHaveBeenCalled();
    await act(async () => { ui.store.setState({ sessions: {} }); });
    await waitFor(() => expect(p.update.install).toHaveBeenCalledOnce());
  });

  it('a failed agent says what failed in plain words, with Try again that runs just that agent', async () => {
    const { host } = setup({ state: 'idle' }, agents([row({ status: 'failed', error: 'it took too long and was stopped' })]));
    expect(await screen.findByText(G.failed('OpenCode', 'it took too long and was stopped'))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: G.retry }));
    expect(host.handlers['agentUpdates.run']).toHaveBeenCalledWith({ ids: ['opencode'] });
    expect(centreState().phase).toBe('agents');
  });
});
