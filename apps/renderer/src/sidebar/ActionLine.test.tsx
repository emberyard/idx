import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { APPROVALS } from '#config';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import type { Permission } from '../host/rpc';
import { Sidebar } from './Sidebar';

/*
 * ticket 1757: the action line under a waiting chat. It finds things by test id; every press goes through the arm delay and the pointer-arrival rule.
 */
const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }) };
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const armed = () => wait(APPROVALS.armMs + 60);

const world = (req: Partial<Permission> | null, opts: { error?: string; status?: 'needs_you' | 'error' | 'idle' } = {}) => {
  const session = makeSession({ id: 'w', projectId: 'p1', title: 'Waiting chat', status: opts.status ?? 'needs_you', lastEventAt: now, ...(opts.error ? { lastError: opts.error } : {}) });
  const attention = [makeAttention({ sessionId: 'w', projectId: 'p1', kind: req ? 'permission' : 'error', since: now - 60_000 })];
  const permissions = req ? { w: [makePermission({ id: 'r1', sessionId: 'w', ...req })] } : {};
  return { recentLoad: { status: 'ready' as const, error: null }, projects, sessions: { w: session }, attention, permissions, activeProjectId: 'p1', windowProjectIds: ['p1'], liveKnown: true, live: { w: true }, nav: { ...DEFAULT_NAV, expanded: ['p1'] } } as never;
};
type Call = { method: string; params?: unknown };
const answers = (client: unknown) => (client as { calls: Call[] }).calls.filter((c) => c.method === 'session.answerPermission');
const safe = { risk: { level: 'safe', reason: 'ok' } as never };

describe('ticket 1757: the action line', () => {
  it('ticket 1872: every action is a full-size hit target (24 px), with the row no taller for it', () => {
    renderWithIdx(<Sidebar />, { state: world(safe) });
    for (const id of ['action-allow', 'action-deny']) expect(screen.getByTestId(id)).toHaveClass('min-h-control-xs');
    expect(screen.getByTestId('action-deny').parentElement).toHaveClass('-my-0.5');
  });

  it('a waiting chat has the line under its title; the old triangle is not on the title line', () => {
    renderWithIdx(<Sidebar />, { state: world(safe) });
    const row = document.querySelector('[data-chat-row="w"]')!;
    expect(row.querySelector('[data-action-line]')).not.toBeNull();
    expect(row.querySelector('[data-row-meta] [data-r2] [data-row-mark-kind]')).toBeNull();
  });

  it('a press right after the line appears does nothing (arm delay, mouse included); after it, Low risk starts the 5 s undo, and the answer says "from sidebar"', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: world(safe) });
    await user.hover(screen.getByTestId('action-allow'));
    await user.click(screen.getByTestId('action-allow'));
    expect(screen.getByTestId('action-arming')).toBeInTheDocument();
    expect(document.querySelector('[data-action-state]')).toHaveAttribute('data-action-state', 'idle');
    await armed();
    await user.hover(screen.getByTestId('action-allow'));
    await user.click(screen.getByTestId('action-allow'));
    expect(document.querySelector('[data-action-state]')).toHaveAttribute('data-action-state', 'undo');
    expect(answers(client)).toHaveLength(0);
    await armed();
    await user.hover(screen.getByTestId('action-run-now'));
    await user.click(screen.getByTestId('action-run-now'));
    await waitFor(() => expect(answers(client)).toHaveLength(1));
    expect((answers(client)[0]!.params as { via?: string }).via).toBe('sidebar');
  });

  it('a button that was already under a resting pointer (never entered after the line appeared) does nothing', async () => {
    const { client } = renderWithIdx(<Sidebar />, { state: world(safe) });
    await armed();
    fireEvent.click(screen.getByTestId('action-allow'), { detail: 1 });
    expect(document.querySelector('[data-action-state]')).toHaveAttribute('data-action-state', 'idle');
    expect(answers(client)).toHaveLength(0);
  });

  it('Medium risk asks twice: the first press shows the whole command and Allow again, nothing is sent until the second press', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: world({ input: { command: 'npm install' }, risk: { level: 'caution', reason: 'Install scripts can run.' } as never }) });
    await armed();
    await user.hover(screen.getByTestId('action-allow'));
    await user.click(screen.getByTestId('action-allow'));
    expect(document.querySelector('[data-action-state]')).toHaveAttribute('data-action-state', 'confirm');
    expect(screen.getByTestId('action-cancel')).toBeInTheDocument();
    expect(answers(client)).toHaveLength(0);
  });

  it('High risk is never allowed here: Review opens the chat, Deny works', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: world({ input: { command: 'rm -rf dist/' }, risk: { level: 'serious', reason: 'Deletes files.' } as never }) });
    expect(screen.queryByTestId('action-allow')).toBeNull();
    await armed();
    await user.hover(screen.getByTestId('action-deny'));
    await user.click(screen.getByTestId('action-deny'));
    await waitFor(() => expect(answers(client)).toHaveLength(1));
    expect(answers(client)[0]!.params).toMatchObject({ decision: 'deny' });
  });

  it('IDX-1775: High risk has no Review (the row click opens the chat) and Allow is not offered; Deny still works', async () => {
    const { client } = renderWithIdx(<Sidebar />, { state: world({ input: { command: 'rm -rf dist/' }, risk: { level: 'serious', reason: 'Deletes files.' } as never }) });
    expect(screen.queryByTestId('action-review')).toBeNull();
    expect(screen.queryByTestId('action-allow')).toBeNull();
    expect(screen.getByTestId('action-deny')).toBeInTheDocument();
    expect(answers(client)).toHaveLength(0);
  });

  it('a held request is never Allow, and has no Review', () => {
    renderWithIdx(<Sidebar />, { state: world({ held: { key: 'k', category: 'publish', reason: 'Publishes' } as never }) });
    expect(screen.queryByTestId('action-allow')).toBeNull();
    expect(screen.queryByTestId('action-review')).toBeNull();
  });

  it('a command too long to show whole is not Allow, and has no Review', () => {
    renderWithIdx(<Sidebar />, { state: world({ input: { command: `git commit -m ${'x'.repeat(300)}` }, ...safe }) });
    expect(screen.queryByTestId('action-allow')).toBeNull();
    expect(screen.queryByTestId('action-review')).toBeNull();
  });

  it('one question with short choices: the choices are buttons and a click answers with that choice; the key 1 answers nothing', async () => {
    const input = { questions: [{ question: 'Which branch?', header: 'b', multiSelect: false, options: [{ label: 'main', description: '' }, { label: 'release/v2', description: '' }] }] };
    const { user, client } = renderWithIdx(<Sidebar />, { state: world({ tool: 'AskUserQuestion', isQuestion: true, input }) });
    expect(screen.getAllByTestId('action-choice')).toHaveLength(2);
    await armed();
    await user.keyboard('1');
    expect(answers(client)).toHaveLength(0);
    await user.hover(screen.getAllByTestId('action-choice')[1]!);
    await user.click(screen.getAllByTestId('action-choice')[1]!);
    await waitFor(() => expect(answers(client)).toHaveLength(1));
    expect(answers(client)[0]!.params).toMatchObject({ decision: 'allow', answers: { 'Which branch?': 'release/v2' }, via: 'sidebar' });
  });

  it('several questions say Answer (opens the chat); a plan says Review plan', () => {
    const q = (n: string) => ({ question: n, header: n, multiSelect: false, options: [{ label: 'a', description: '' }] });
    const a = renderWithIdx(<Sidebar />, { state: world({ tool: 'AskUserQuestion', isQuestion: true, input: { questions: [q('one'), q('two')] } }) });
    expect(screen.getByTestId('action-open')).toHaveTextContent('Answer');
    a.unmount();
    renderWithIdx(<Sidebar />, { state: world({ tool: 'ExitPlanMode', input: { plan: '# Migrate the ledger' } }) });
    expect(screen.getByTestId('action-open')).toHaveTextContent('Review plan');
  });

  it('IDX-1775: a failed row that cannot be retried has Dismiss and no Open; clicking the row opens the chat', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: world(null, { status: 'error', error: 'Claude Code stopped with an error' }) });
    const row = document.querySelector('[data-chat-row="w"]')!;
    expect(row.querySelector('[data-action-kind="error"]')).not.toBeNull();
    expect(screen.getByTestId('action-dismiss')).toBeInTheDocument();
    expect(screen.queryByTestId('action-open')).toBeNull();
    await user.click(row.querySelector(':scope > button') as HTMLElement);
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('w'));
  });

  it('IDX-1775: a retryable failure keeps Retry and Dismiss, still no Open', () => {
    renderWithIdx(<Sidebar />, { state: world(null, { status: 'error', error: 'API Error: 529 overloaded' }) });
    expect(screen.getByTestId('action-retry')).toBeInTheDocument();
    expect(screen.getByTestId('action-dismiss')).toBeInTheDocument();
    expect(screen.queryByTestId('action-open')).toBeNull();
  });

  it('IDX-1775: a question with choices has no Open next to the choices', () => {
    const input = { questions: [{ question: 'Which branch?', header: 'b', multiSelect: false, options: [{ label: 'main', description: '' }] }] };
    renderWithIdx(<Sidebar />, { state: world({ tool: 'AskUserQuestion', isQuestion: true, input }) });
    expect(screen.getAllByTestId('action-choice')).toHaveLength(1);
    expect(screen.queryByTestId('action-open')).toBeNull();
  });

  it('IDX-1775: the Failed mark and line clear when the chat works again (no stale Failed)', () => {
    const w = world(null, { status: 'error', error: 'API Error: 529 overloaded' }) as { sessions: { w: { status: string } } };
    const { store } = renderWithIdx(<Sidebar />, { state: w as never });
    expect(document.querySelector('[data-action-kind="error"]')).not.toBeNull();
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, w: { ...s.sessions.w!, status: 'working' } } })); });
    expect(document.querySelector('[data-action-kind="error"]')).toBeNull();
  });

  it('the buttons are not Tab stops of the list', () => {
    renderWithIdx(<Sidebar />, { state: world(safe) });
    for (const b of document.querySelectorAll('[data-action-buttons] button')) expect(b).toHaveAttribute('tabindex', '-1');
  });

  it('ticket 1767: the action line is inside the row box, which carries the one hover and selected fill', () => {
    renderWithIdx(<Sidebar />, { state: world(safe) });
    const box = document.querySelector('[data-chat-row="w"]') as HTMLElement;
    expect(box).toHaveAttribute('data-one-box');
    expect(box.contains(document.querySelector('[data-action-line]'))).toBe(true);
    expect(box.className).toContain('hover:bg-overlay-hover');
    // the title control paints no fill of its own, so the line is never outside the highlighted box
    const control = box.querySelector(':scope > button') as HTMLElement;
    expect(control.className).not.toContain('state-fill');
    expect(control.className).not.toContain('bg-overlay-selected');
  });

  it('ticket 1767: the actions are quiet text actions, never filled buttons', () => {
    renderWithIdx(<Sidebar />, { state: world(safe) });
    const buttons = [...document.querySelectorAll('[data-action-buttons] button')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      expect(b).toHaveAttribute('data-variant', 'quiet');
      expect(b.className.split(/\s+/).filter((c) => /^bg-/.test(c))).toEqual([]);
    }
  });

  it('ticket 1767: clicking the empty space of the line opens the chat like the row; a button press does not', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: world(safe) });
    await user.click(screen.getByTestId('action-allow'));
    expect(store.getState().activeSessionByProject['p1']).not.toBe('w');
    await user.click(document.querySelector('[data-action-block]') as HTMLElement);
    await waitFor(() => expect(store.getState().activeSessionByProject['p1']).toBe('w'));
  });
});
