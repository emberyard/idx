import { NIGHTLY_CHANNEL } from '#config';
import { describeUpdate } from './updateText';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_NAME, UPDATE_READY, UPDATE_RESTART_SHEET } from '#config';
import type { Message, Session } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage } from '../test/fixtures';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { RestartSheet } from './RestartSheet';
import { resetRestartSheet, sheetState } from './restartSheetState';
import { putOffCard, resetReadyCard, showCard } from './readyCardState';
import { UpdateButton } from './UpdateButton';
import { restartFacts, stoppingJobs } from './restartFacts';
import { UpdateProgress, reasonOf } from './UpdateProgress';

const VERSION = '0.1.86-nightly.20261202.cd48a1234567';
const sess = (id: string, status: string, over: Record<string, unknown> = {}) => ({ id, title: `Chat ${id}`, status, archived: false, projectId: 'p', ...over }) as unknown as Session;
const task = (taskId: string, over: Record<string, unknown> = {}) => ({ type: 'task', taskId, taskType: 'local_bash', description: 'dev server', background: true, status: 'running', ...over });
const msg = (id: string, sessionId: string, parts: unknown[]): Message => makeMessage({ id, sessionId, role: 'assistant', parts: parts as never });

/** Ticket 1735: the card opens by itself only when nothing runs; these older tests look at the card itself, so it starts opened (as after a click on the icon). */
let forceShown = true;
function setup(state: Record<string, unknown>, list: Session[] = [], settings: Record<string, unknown> = {}, running?: () => unknown, version = VERSION) {
  if (forceShown) showCard(version);
  const p = preloadMock();
  vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version });
  vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
  vi.mocked(p.update.install).mockResolvedValue(undefined);
  const host = createFakeHost({ 'session.list': () => list, 'settings.get': (() => settings) as never,
    // ticket 1926: the host says which working chats carry on.
    'restart.preview': (() => ({ chats: list.map((s) => ({ sessionId: s.id, after: settings.autoContinueInterrupted === false ? 'stops' : 'carries' })), commands: [] })) as never, ...(running ? { 'running.list': running as never } : {}) });
  const ui = renderWithIdx(<><UpdateProgress /><UpdateButton /><RestartSheet /></>, { client: host, state: state as never });
  return { p, ui };
}

describe('IDX-1630: a Nightly update card is named by date and build, with the rest in the hover text', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); });
  afterEach(() => resetRestartSheet());
  it('shows "0.1.90-nightly.20261203.4" and keeps the commit id out of the visible text', async () => {
    const p = preloadMock();
    vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version: '0.1.90-nightly.20261203.4', notes: ['2 changes', '0.1.90 · bf84164c0'] });
    vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
    renderWithIdx(<UpdateProgress />, { client: createFakeHost({ 'session.list': () => [] }), state: {} as never });
    const title = await screen.findByTestId('update-ready-title');
    expect(title).toHaveTextContent('Update ready · 0.1.90-nightly.20261203.4');
    expect(title.textContent).not.toContain('bf84164');
    expect(title).toHaveAttribute('aria-description', '2 changes. 0.1.90 · bf84164c0');
  });
});

describe('ticket 1863: an older build over newer files', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); });
  afterEach(() => resetRestartSheet());
  it('the card says so, and About says the same', async () => {
    const p = preloadMock();
    vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version: VERSION, restartOnly: true });
    vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
    showCard(VERSION);
    renderWithIdx(<UpdateProgress />, { client: createFakeHost({ 'session.list': () => [] }), state: {} as never });
    expect(await screen.findByTestId('update-ready-title')).toHaveTextContent(NIGHTLY_CHANNEL.words.olderBuild);
    expect(describeUpdate({ state: 'ready', version: VERSION, restartOnly: true }).text).toBe(NIGHTLY_CHANNEL.words.olderBuild);
  });
});

describe('IDX-1597: the update card says what is ready and why it waits', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); });
  afterEach(() => resetRestartSheet());

  it('from the first second: "Update ready · <whole version>", never "Updating…"; nothing running says so and has one button', async () => {
    setup({});
    expect(await screen.findByTestId('update-ready-title')).toHaveTextContent(UPDATE_READY.title(VERSION));
    await waitFor(() => expect(screen.getByTestId('update-ready-reason')).toHaveTextContent(UPDATE_READY.nothing));
    expect(screen.queryByText(/Updating/)).toBeNull();
    expect(screen.getByRole('button', { name: UPDATE_READY.restartNow })).toBeTruthy();
    expect(screen.queryByRole('button', { name: UPDATE_READY.whenFinish })).toBeNull();
    // whole, never cut in the middle
    expect(screen.getByTestId('update-ready-title').textContent).not.toContain('…');
  });

  it('with work running it names it from live data and offers Restart now and When they finish; When they finish arms the restart', async () => {
    const user = userEvent.setup();
    const all = { a: sess('a', 'working'), b: sess('b', 'working'), c: sess('c', 'needs_you'), d: sess('d', 'idle'), e: sess('e', 'working', { archived: true }) };
    setup({ sessions: all, permissions: { c: [{ id: 'p', sessionId: 'c', tool: 'Bash', input: {}, suggestions: [], ts: 1 }] } }, [all.a, all.b, all.c]);
    expect(await screen.findByTestId('update-ready-reason')).toHaveTextContent('Waiting for 2 chats to finish and 1 chat for your answer.');
    expect(screen.getByRole('button', { name: UPDATE_READY.restartNow })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: UPDATE_READY.whenFinish }));
    expect(sheetState().armed).toBe(true);
    expect(screen.getByTestId('update-progress').getAttribute('data-waiting')).toBe('true');
    expect(screen.queryByRole('button', { name: UPDATE_READY.whenFinish })).toBeNull();
  });

  it('updates as the work changes (live): the reason follows the store', async () => {
    const { ui } = setup({ sessions: { a: sess('a', 'working') } });
    expect(await screen.findByTestId('update-ready-reason')).toHaveTextContent('Waiting for 1 chat to finish.');
    await act(async () => { ui.store.setState({ sessions: {} }); });
    expect(screen.getByTestId('update-ready-reason')).toHaveTextContent(UPDATE_READY.nothing);
  });

  it('counts only the background jobs a restart stops (the CLI\'s own tracked ones, running, in a live chat); not sub-agents, not detached jobs, not other chats\' ended ones', () => {
    const messages = {
      a: [msg('m1', 'a', [task('t1'), task('t2', { taskType: 'monitor' }), task('t3', { taskType: 'local_agent' }), task('t4', { detached: true }), task('t5', { status: 'completed' }), task('t6', { background: false })]), msg('m2', 'a', [task('t1', { status: 'completed' })])],
      b: [msg('m3', 'b', [task('u1')])],
    };
    expect(stoppingJobs(messages.a)).toBe(1); // t2 only: t1 later ended
    const f = restartFacts({ sessions: { a: sess('a', 'working'), b: sess('b', 'idle') } as never, messages, live: { a: true }, attention: [] });
    expect(f).toEqual({ working: 1, waiting: 0, jobsStop: 1 }); // b is not live: its job is gone
    expect(reasonOf(f)).toBe('Waiting for 1 chat to finish. 1 background job will stop.');
    expect(reasonOf({ working: 0, waiting: 0, jobsStop: 3 })).toBe('3 background jobs will stop.');
  });
});

describe('ticket 1696: the card agrees with the sidebar row about what is working', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); });
  afterEach(() => resetRestartSheet());

  it('a chat whose row reads running because of programs it started is counted, never "nothing is running"', async () => {
    const a = sess('a', 'idle');
    const proc = { pid: 1, kind: 'agent', alive: true, statusLine: null, statusAt: null } as never;
    setup({ sessions: { a }, chatAgents: { a: [proc] } }, [a]);
    const reason = await screen.findByTestId('update-ready-reason');
    expect(reason).not.toHaveTextContent(UPDATE_READY.nothing);
    expect(reason).toHaveTextContent('Waiting for 1 chat to finish.');
  });

  it('when the running list cannot be read the card says it could not check', async () => {
    setup({}, [], {}, () => { throw new Error('down'); });
    await waitFor(() => expect(screen.getByTestId('update-ready-reason')).toHaveTextContent(UPDATE_READY.unknown));
  });
});

describe('IDX-1597: the confirm after Restart now', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); });
  afterEach(() => resetRestartSheet());

  const open = async (state: Record<string, unknown>, list: Session[], settings: Record<string, unknown> = {}) => {
    const user = userEvent.setup();
    const r = setup(state, list, settings);
    await user.click(await screen.findByTestId('update-ready-restart'));
    return { user, ...r };
  };

  it('title names the product, one line per chat with what stopping costs, a jobs line only for jobs that stop, one sentence after, Restart now + Cancel', async () => {
    const list = [sess('a', 'working'), sess('b', 'needs_you')];
    await open({ sessions: { a: list[0], b: list[1] }, messages: { a: [msg('m', 'a', [task('t1'), task('t2')])] }, live: { a: true } }, list);
    const sheet = await screen.findByTestId('restart-sheet-chats');
    expect(screen.getByRole('heading', { name: `Restart ${PRODUCT_NAME} now?` })).toBeTruthy();
    expect(within(sheet).getByText('Chat a').parentElement).toHaveTextContent('Continues by itself after');
    expect(within(sheet).getByText('Chat b').parentElement).toHaveTextContent('Still waits for you after');
    expect(screen.getByTestId('restart-sheet-jobs')).toHaveTextContent('2 background jobs will stop');
    expect(screen.queryByTestId('restart-sheet-after')).toBeNull(); // the rows say it
    // ticket 1911: the card is the question: one pair of buttons, nothing opened over it.
    expect(screen.getAllByRole('button', { name: UPDATE_RESTART_SHEET.restartNow })).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    const now = screen.getByTestId('restart-sheet-now');
    expect(now).toHaveTextContent(UPDATE_RESTART_SHEET.restartNow);
    expect(now.className).not.toMatch(/danger/);
    expect(screen.getByTestId('restart-sheet-cancel')).toHaveFocus(); // the standing guard rule: Cancel is the default
    expect(within(screen.getByTestId('restart-sheet-chats').parentElement as HTMLElement).queryByText(/Update now|Update anyway|Later|idle/)).toBeNull();
  });

  it('no jobs line when no job stops', async () => {
    await open({ sessions: { a: sess('a', 'working') } }, [sess('a', 'working')]);
    await screen.findByTestId('restart-sheet-chats');
    expect(screen.queryByTestId('restart-sheet-jobs')).toBeNull();
  });

  it('the sentence follows the setting: on by default (nothing stored), an explicit Off says to press Continue and does not promise a resume', async () => {
    await open({ sessions: { a: sess('a', 'working') } }, [sess('a', 'working')], { autoContinueInterrupted: false });
    const sheet = await screen.findByTestId('restart-sheet-chats');
    expect(screen.getByTestId('restart-sheet-after')).toHaveTextContent(UPDATE_RESTART_SHEET.afterOff);
    expect(within(sheet).getByText('Chat a').parentElement).toHaveTextContent('Stops mid-step');
    expect(within(sheet).getByText('Chat a').parentElement).not.toHaveTextContent('Continues');
  });
});

describe('IDX-1644: the card never says "Nothing is running" while a helper or background job is live', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); });
  afterEach(() => resetRestartSheet());
  const live = (kind: string, id: string, sessionId = 'a', over: Record<string, unknown> = {}) => ({ id, kind, name: id, sessionId, alive: 'proven', startedBy: { chatName: 'Chat a' }, ...over });
  const runList = (items: unknown[], enabled = true) => () => ({ enabled, checkedAt: 1, truncated: false, items, counts: { total: items.length, flagged: 0, long: 0, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 0 }, limits: { longHours: 6, silentMinutes: 30, tokenThousands: 5000 } });

  it('an idle chat with a live helper and two background jobs: the card names them and offers When they finish', async () => {
    setup({ sessions: { a: sess('a', 'idle') } }, [sess('a', 'idle')], {}, runList([live('helper', 'h1'), live('job', 'j1'), live('job', 'j2')]));
    expect(await screen.findByText('1 helper and 2 background jobs are still working.')).toBeTruthy();
    expect(screen.getByTestId('update-ready-reason').textContent).not.toContain(UPDATE_READY.nothing);
    expect(screen.getByRole('button', { name: UPDATE_READY.whenFinish })).toBeTruthy();
  });

  it('an idle chat with one live background job is busy too', async () => {
    setup({ sessions: { a: sess('a', 'idle') } }, [sess('a', 'idle')], {}, runList([live('job', 'j1')]));
    expect(await screen.findByText('1 background job is still working.')).toBeTruthy();
  });

  it('nothing live (a stored record, a detached job do not count) still says "Nothing is running"', async () => {
    setup({}, [], {}, runList([live('helper', 'h1', 'a', { alive: 'record' }), live('detached', 'd1')]));
    await waitFor(() => expect(screen.getByTestId('update-ready-reason')).toHaveTextContent(UPDATE_READY.nothing));
  });

  it('no answer from the running list is never "Nothing is running"', async () => {
    setup({}, [], {}, () => { throw new Error('down'); });
    expect(await screen.findByTestId('update-ready-reason')).toHaveTextContent(UPDATE_READY.unknown);
    expect(screen.getByTestId('update-ready-reason').textContent).not.toContain(UPDATE_READY.nothing);
  });

  it('Restart now lists the idle chat with its helper and jobs', async () => {
    const user = userEvent.setup();
    setup({ sessions: { a: sess('a', 'idle') } }, [sess('a', 'idle')], {}, runList([live('helper', 'h1'), live('job', 'j1')]));
    await user.click(await screen.findByTestId('update-ready-restart'));
    const sheet = await screen.findByTestId('restart-sheet-chats');
    expect(within(sheet).getByText('Chat a').parentElement).toHaveTextContent('1 helper and 1 background job stop');
  });

  it('the sheet check fails closed: a failed running list is "could not check", not an install', async () => {
    const user = userEvent.setup();
    const { p } = setup({}, [], {}, () => { throw new Error('down'); });
    await user.click(await screen.findByTestId('update-ready-restart'));
    expect(await screen.findByTestId('restart-sheet-retry')).toBeTruthy();
    expect(vi.mocked(p.update.install)).not.toHaveBeenCalled();
  });
});

describe('ticket 1735: Later, the footer icon and a card that stays out of the way', () => {
  beforeEach(() => { resetRestartSheet(); resetReadyCard(); forceShown = false; });
  afterEach(() => { resetRestartSheet(); resetReadyCard(); forceShown = true; });
  const busy = { sessions: { a: sess('a', 'working') } };

  it('buttons read Restart now, When they finish, Later in that order, with Later quiet', async () => {
    forceShown = true;
    setup(busy, [sess('a', 'working')]);
    await screen.findByTestId('update-ready-later');
    const ids = screen.getByTestId('update-progress').querySelectorAll('button');
    expect([...ids].map((b) => b.textContent)).toEqual([UPDATE_READY.restartNow, UPDATE_READY.whenFinish, UPDATE_READY.later]);
  });

  it('nothing running: the card opens by itself; Later folds it away and keeps the footer icon', async () => {
    const user = userEvent.setup();
    setup({});
    await user.click(await screen.findByTestId('update-ready-later'));
    expect(screen.queryByTestId('update-progress')).toBeNull();
    expect(screen.getByTestId('update-centre-button')).toBeTruthy();
    expect(sheetState().armed).toBe(false);
  });

  it('the icon brings the card back, and a click on Later never takes focus anywhere odd', async () => {
    const user = userEvent.setup();
    setup({});
    await user.click(await screen.findByTestId('update-ready-later'));
    await user.click(within(screen.getByTestId('update-centre-button')).getByRole('button'));
    expect(await screen.findByTestId('update-ready-title')).toBeTruthy();
    expect(screen.getByTestId('update-progress').contains(document.activeElement)).toBe(false);
  });

  it('the same build does not come back by itself; a newer one does', async () => {
    const first = setup({});
    await userEvent.setup().click(await screen.findByTestId('update-ready-later'));
    await waitFor(() => expect(screen.queryByTestId('update-progress')).toBeNull());
    first.ui.unmount();
    setup({}, [], {}, undefined, VERSION);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('update-progress')).toBeNull();
    screen.getByTestId('update-centre-button');
  });

  it('a newer build brings the card back (nothing running)', async () => {
    putOffCard(VERSION);
    setup({}, [], {}, undefined, '0.1.87-nightly.20261210.aaaaaaaaaaaa');
    expect(await screen.findByTestId('update-ready-title')).toHaveTextContent('0.1.87-nightly');
  });

  it('chats working: the card does not open by itself; the icon shows a calm dot; a click opens the card', async () => {
    const user = userEvent.setup();
    setup(busy, [sess('a', 'working')]);
    await screen.findByTestId('update-centre-button');
    expect(screen.queryByTestId('update-progress')).toBeNull();
    expect(screen.getByTestId('update-ready-dot')).toBeTruthy();
    await user.click(within(screen.getByTestId('update-centre-button')).getByRole('button'));
    expect(await screen.findByTestId('update-ready-reason')).toHaveTextContent('Waiting for 1 chat to finish.');
    expect(screen.queryByTestId('update-ready-dot')).toBeNull();
  });

  it('chats waiting on the person count the same: no card by itself', async () => {
    setup({ sessions: { c: sess('c', 'needs_you') }, permissions: { c: [{ id: 'p', sessionId: 'c', tool: 'Bash', input: {}, suggestions: [], ts: 1 }] } }, [sess('c', 'needs_you')]);
    await screen.findByTestId('update-ready-dot');
    expect(screen.queryByTestId('update-progress')).toBeNull();
  });

  it('a put-off build stays out of the way even when everything goes idle', async () => {
    putOffCard(VERSION);
    const s = setup({});
    await screen.findByTestId('update-ready-dot');
    expect(screen.queryByTestId('update-progress')).toBeNull();
    s.ui.unmount();
  });

  it('When they finish already chosen keeps the card up and has no Later', async () => {
    const user = userEvent.setup();
    forceShown = true;
    setup(busy, [sess('a', 'working')]);
    await user.click(await screen.findByTestId('update-ready-wait'));
    expect(sheetState().armed).toBe(true);
    expect(screen.queryByTestId('update-ready-later')).toBeNull();
    expect(screen.getByTestId('update-ready-cancel')).toBeTruthy();
  });
});
