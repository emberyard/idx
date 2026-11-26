import { ATTENTION_BELL, STOPPED_ASK } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAllowAllSafe } from '../approval/AllowAllSafeButton';
import { resetPending } from '../approval/pending';
import type { Permission } from '../host/rpc';
import type { IdxState } from '../store/store';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AttentionBell } from './AttentionBell';

/**
 * Design v5: the bell in the sidebar footer. A count only while a chat needs the person; the popover lists every waiting chat; a request is answered with the
 * approval card's own steps; High risk, a stopped chat and every non-tool ask show Open chat only.
 */
const now = Date.now();
const MIN = 60_000;
const projects = { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site' }) };
const ask = (id: string, level: 'safe' | 'caution' | 'serious', command: string, extra: Partial<Permission> = {}): Permission =>
  makePermission({ id: `r-${id}`, sessionId: id, tool: 'Bash', input: { command }, ts: now - MIN, risk: { level, reason: `Because ${id}` }, ...extra });
const chat = (id: string, title: string) => makeSession({ id, projectId: 'p1', title, lastEventAt: now - MIN, providerSessionId: `prov-${id}` });
const world = (o: Partial<IdxState> = {}): Partial<IdxState> => ({
  projects, activeProjectId: 'p1', windowProjectIds: ['p1'], live: { low: true, med: true, high: true, q: true }, liveKnown: true,
  sessions: { low: chat('low', 'Reads the logs'), med: chat('med', 'Sends the batch'), high: chat('high', 'Wipes the cache'), q: chat('q', 'Which database?'), idle: chat('idle', 'Quiet') },
  attention: [
    makeAttention({ sessionId: 'low', projectId: 'p1', kind: 'permission', since: now - 5 * MIN }),
    makeAttention({ sessionId: 'med', projectId: 'p1', kind: 'permission', since: now - 4 * MIN }),
    makeAttention({ sessionId: 'high', projectId: 'p1', kind: 'permission', since: now - 3 * MIN }),
    makeAttention({ sessionId: 'q', projectId: 'p1', kind: 'question', since: now - 2 * MIN }),
  ],
  permissions: { low: [ask('low', 'safe', 'ls logs')], med: [ask('med', 'caution', 'node send.mjs --batch x')], high: [ask('high', 'serious', 'rm -rf cache')] },
  ...o,
});
const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as { permissionId: string; decision: string });
const block = (id: string) => document.querySelector<HTMLElement>(`[data-bell-block="${id}"]`)!;
const open = async (user: { click(el: Element): Promise<void> }) => user.click(screen.getByTestId('attention-bell'));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { resetPending(); resetAllowAllSafe(); vi.useRealTimers(); });

describe('the bell: its count', () => {
  it('shows no badge while nothing waits', () => {
    renderWithIdx(<AttentionBell />, { state: world({ attention: [], permissions: {} }) });
    expect(screen.getByTestId('attention-bell')).toBeInTheDocument();
    expect(screen.queryByTestId('attention-badge')).toBeNull();
  });
  it('shows the count of waiting chats (one list: the idle chat is not in it)', () => {
    renderWithIdx(<AttentionBell />, { state: world() });
    expect(screen.getByTestId('attention-badge')).toHaveTextContent('4');
  });
  it('opens a quiet all-clear when nothing is waiting', async () => {
    const { user } = renderWithIdx(<AttentionBell />, { state: world({ attention: [], permissions: {} }) });
    await open(user);
    expect(screen.getByTestId('bell-popover')).toHaveTextContent('All clear');
    expect(document.querySelector('[data-bell-block]')).toBeNull();
  });
});

describe('the bell: the popover', () => {
  it('lists one block per waiting chat with its title, risk word, one sentence and the command; the header counts them', async () => {
    const { user } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    expect(screen.getByTestId('bell-header')).toHaveTextContent(ATTENTION_BELL.header(4));
    expect([...document.querySelectorAll('[data-bell-block]')].map((b) => b.getAttribute('data-bell-block')).sort()).toEqual(['high', 'low', 'med', 'q']);
    const med = within(block('med'));
    expect(med.getByTestId('bell-title')).toHaveTextContent('Sends the batch');
    expect(med.getByTestId('bell-risk')).toHaveTextContent('Medium risk');
    expect(med.getByTestId('bell-command')).toHaveTextContent('node send.mjs --batch x');
    expect(within(block('q')).queryByTestId('bell-risk')).toBeNull();
  });

  it('Allow all low-risk shows only when a low-risk approval waits, and runs the existing allow-all-safe confirmation', async () => {
    const { user, store } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    await user.click(screen.getByTestId('bell-allow-all'));
    expect(store.getState().view).toBe('home'); // the same confirmation as the Inbox's button, shown there
    expect(screen.queryByTestId('bell-popover')).toBeNull();
  });

  it('no Allow all low-risk when none of the waiting requests is low risk', async () => {
    const { user } = renderWithIdx(<AttentionBell />, { state: world({ permissions: { med: [ask('med', 'caution', 'x')] } }) });
    await open(user);
    expect(screen.getByTestId('bell-popover')).toBeInTheDocument();
    expect(screen.queryByTestId('bell-allow-all')).toBeNull();
  });

  it('Allow on a low-risk request starts the same Undo window as the card, and sends once it ends', async () => {
    const { user, client } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    await user.click(within(block('low')).getByTestId('bell-allow'));
    expect(within(block('low')).getByTestId('bell-undo')).toBeInTheDocument();
    expect(answers(client.calls)).toEqual([]);
    act(() => { vi.advanceTimersByTime(6_000); });
    expect(answers(client.calls)).toEqual([expect.objectContaining({ permissionId: 'r-low', decision: 'allow' })]);
  });

  it('Undo cancels a low-risk Allow: nothing is sent', async () => {
    const { user, client } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    await user.click(within(block('low')).getByTestId('bell-allow'));
    await user.click(within(block('low')).getByTestId('bell-undo-button'));
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(answers(client.calls)).toEqual([]);
  });

  it('a medium request asks once more (Allow this?) before anything is sent', async () => {
    const { user, client } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    await user.click(within(block('med')).getByTestId('bell-allow'));
    expect(answers(client.calls)).toEqual([]);
    expect(within(block('med')).getByTestId('bell-allow')).toHaveTextContent(ATTENTION_BELL.confirm);
    act(() => { vi.advanceTimersByTime(1_000); });
    await user.click(within(block('med')).getByTestId('bell-allow'));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ permissionId: 'r-med', decision: 'allow' })]);
  });

  it('Deny is sent at once, by the same function', async () => {
    const { user, client } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    await user.click(within(block('med')).getByTestId('bell-deny'));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ permissionId: 'r-med', decision: 'deny' })]);
  });

  it('a High request shows Open chat only: nothing here can allow it (the hold stays in the chat)', async () => {
    const { user, client } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    const high = within(block('high'));
    expect(high.getByTestId('bell-open')).toBeInTheDocument();
    expect(high.queryByTestId('bell-allow')).toBeNull();
    expect(high.queryByTestId('bell-deny')).toBeNull();
    expect(high.getByTestId('bell-risk')).toHaveTextContent('High risk');
    expect(answers(client.calls)).toEqual([]);
  });

  it('a question waiting in a stopped chat says "Stopped · question waiting" (ticket 371); a running one does not', async () => {
    const { user } = renderWithIdx(<AttentionBell />, { state: world({ live: { low: true, med: true, high: true } }) });
    await open(user);
    expect(within(block('q')).getByTestId('bell-stopped')).toHaveTextContent(STOPPED_ASK.copy.railQuestion);
    expect(within(block('low')).queryByTestId('bell-stopped')).toBeNull();
  });

  it('a question and a stopped chat show Open chat only', async () => {
    const { user } = renderWithIdx(<AttentionBell />, { state: world({ live: { med: true, high: true, q: true } }) });
    await open(user);
    expect(within(block('q')).queryByTestId('bell-allow')).toBeNull();
    expect(within(block('q')).getByTestId('bell-open')).toBeInTheDocument();
    expect(within(block('low')).queryByTestId('bell-allow')).toBeNull(); // stopped: it resumes inside the chat
    expect(within(block('low')).getByTestId('bell-open')).toBeInTheDocument();
    expect(within(block('med')).getByTestId('bell-allow')).toBeInTheDocument();
  });

  it('the title and Open chat jump to that chat and close the popover', async () => {
    const { user, store } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    await user.click(within(block('med')).getByTestId('bell-title'));
    expect(store.getState().activeSessionByProject.p1).toBe('med');
    expect(screen.queryByTestId('bell-popover')).toBeNull();
    await open(user);
    await user.click(within(block('high')).getByTestId('bell-open'));
    expect(store.getState().activeSessionByProject.p1).toBe('high');
    expect(screen.queryByTestId('bell-popover')).toBeNull();
  });

  it('Escape closes it, and the arrow keys move between blocks', async () => {
    const { user } = renderWithIdx(<AttentionBell />, { state: world() });
    await open(user);
    const blocks = [...document.querySelectorAll<HTMLElement>('[data-bell-block]')];
    blocks[0]!.focus();
    fireEvent.keyDown(blocks[0]!, { key: 'ArrowDown' });
    expect(blocks[1]).toHaveFocus();
    fireEvent.keyDown(blocks[1]!, { key: 'ArrowDown' });
    expect(blocks[2]).toHaveFocus();
    fireEvent.keyDown(blocks[2]!, { key: 'ArrowUp' });
    expect(blocks[1]).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('bell-popover')).toBeNull();
  });
});
