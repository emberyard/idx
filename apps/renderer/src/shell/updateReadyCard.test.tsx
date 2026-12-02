import { act, screen, within } from '@testing-library/react';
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
import { restartFacts, stoppingJobs } from './restartFacts';
import { UpdateProgress, reasonOf } from './UpdateProgress';

const VERSION = '0.1.86-nightly.20261202.cd48a1234567';
const sess = (id: string, status: string, over: Record<string, unknown> = {}) => ({ id, title: `Chat ${id}`, status, archived: false, projectId: 'p', ...over }) as unknown as Session;
const task = (taskId: string, over: Record<string, unknown> = {}) => ({ type: 'task', taskId, taskType: 'local_bash', description: 'dev server', background: true, status: 'running', ...over });
const msg = (id: string, sessionId: string, parts: unknown[]): Message => makeMessage({ id, sessionId, role: 'assistant', parts: parts as never });

function setup(state: Record<string, unknown>, list: Session[] = [], settings: Record<string, unknown> = {}) {
  const p = preloadMock();
  vi.mocked(p.update.getStatus).mockResolvedValue({ state: 'ready', version: VERSION });
  vi.mocked(p.update.onStatus).mockImplementation(() => () => {});
  vi.mocked(p.update.install).mockResolvedValue(undefined);
  const host = createFakeHost({ 'session.list': () => list, 'settings.get': (() => settings) as never });
  const ui = renderWithIdx(<><UpdateProgress /><RestartSheet /></>, { client: host, state: state as never });
  return { p, ui };
}

describe('IDX-1597: the update card says what is ready and why it waits', () => {
  beforeEach(() => resetRestartSheet());
  afterEach(() => resetRestartSheet());

  it('from the first second: "Update ready · <whole version>", never "Updating…"; nothing running says so and has one button', async () => {
    setup({});
    expect(await screen.findByTestId('update-ready-title')).toHaveTextContent(UPDATE_READY.title(VERSION));
    expect(screen.getByTestId('update-ready-reason')).toHaveTextContent(UPDATE_READY.nothing);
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
    expect(await screen.findByTestId('update-ready-reason')).toHaveTextContent('Waiting: 2 chats working and 1 chat waiting for you.');
    expect(screen.getByRole('button', { name: UPDATE_READY.restartNow })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: UPDATE_READY.whenFinish }));
    expect(sheetState().armed).toBe(true);
    expect(screen.getByTestId('update-progress').getAttribute('data-waiting')).toBe('true');
    expect(screen.queryByRole('button', { name: UPDATE_READY.whenFinish })).toBeNull();
  });

  it('updates as the work changes (live): the reason follows the store', async () => {
    const { ui } = setup({ sessions: { a: sess('a', 'working') } });
    expect(await screen.findByTestId('update-ready-reason')).toHaveTextContent('Waiting: 1 chat working.');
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
    expect(reasonOf(f)).toBe('Waiting: 1 chat working. 1 background job will stop.');
    expect(reasonOf({ working: 0, waiting: 0, jobsStop: 3 })).toBe('Waiting: nothing is working. 3 background jobs will stop.');
  });
});

describe('IDX-1597: the confirm after Restart now', () => {
  beforeEach(() => resetRestartSheet());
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
    expect(within(sheet).getByText('Chat a').parentElement).toHaveTextContent('mid-step: will be cut and resumed');
    expect(within(sheet).getByText('Chat b').parentElement).toHaveTextContent('waiting on you: nothing lost');
    expect(screen.getByTestId('restart-sheet-jobs')).toHaveTextContent('2 background jobs will stop');
    expect(screen.getByTestId('restart-sheet-after')).toHaveTextContent(UPDATE_RESTART_SHEET.afterOn);
    const now = screen.getByTestId('restart-sheet-now');
    expect(now).toHaveTextContent(UPDATE_RESTART_SHEET.restartNow);
    expect(now.className).not.toMatch(/danger/);
    expect(screen.getByTestId('restart-sheet-cancel')).toHaveFocus(); // the standing guard rule: Cancel is the default
    expect(screen.queryByText(/Update now|Update anyway|Later|idle/)).toBeNull();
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
    expect(within(sheet).getByText('Chat a').parentElement).toHaveTextContent('mid-step: will be cut');
    expect(within(sheet).getByText('Chat a').parentElement).not.toHaveTextContent('resumed');
  });
});
