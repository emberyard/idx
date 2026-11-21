import { APPROVALS, NEEDS_YOU, PROJECTS_PAGE } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatDeck } from './NewChatDeck';

const B = PROJECTS_PAGE.board;
const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) };
const chat = (id: string, title: string, agoMs: number, over: Record<string, unknown> = {}) => makeSession({ id, projectId: 'p1', title, titleSource: 'user', lastEventAt: now - agoMs, lastActivityAt: now - agoMs, ...over });
const waiting = (id: string, level: 'safe' | 'caution' | 'serious') => ({
  sessions: { [id]: chat(id, `Push the branch ${level}`, 60_000, { status: 'needs_you' }) },
  permissions: { [id]: [makePermission({ id: `p-${id}`, sessionId: id, tool: 'Bash', input: { command: level === 'safe' ? 'pnpm test' : 'git push' }, ts: now - 60_000, risk: { level, reason: 'Sends commits' } })] },
  attention: [{ sessionId: id, projectId: 'p1', kind: 'permission', since: now - 60_000 }] as never,
});

describe('ticket 1259 round 2: the New chat page directs agents', () => {
  it('lists what needs you, what is working, the recent chats and the task starters; a starter puts its sentence in the message box', async () => {
    const w = waiting('a', 'caution');
    const sessions = { ...w.sessions, b: chat('b', 'Release notes', 120_000), c: chat('c', 'Rewrite the inbox', 30_000, { status: 'working' }) };
    const { user, store } = renderWithIdx(<NewChatDeck />, { state: { projects, sessions, permissions: w.permissions, attention: w.attention } });
    const needs = screen.getByRole('region', { name: NEEDS_YOU.label });
    expect(within(needs).getByRole('button', { name: /Push the branch/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: B.working })).toHaveTextContent('Rewrite the inbox');
    expect(screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading })).toHaveTextContent('Release notes');
    const starters = screen.getByRole('region', { name: PROJECTS_PAGE.startersHeading });
    expect(within(starters).getAllByRole('button')).toHaveLength(PROJECTS_PAGE.starters.length);
    await user.click(within(starters).getByRole('button', { name: new RegExp(`^${PROJECTS_PAGE.starters[2].label}`) }));
    expect(store.getState().composerInsert?.text).toBe(PROJECTS_PAGE.starters[2].text);
  });

  it('a request rated safe is answered on the page; anything else offers Deny and Review (never a one-click Allow)', async () => {
    const safe = waiting('s', 'safe');
    const { user, client: host } = renderWithIdx(<NewChatDeck />, { state: { projects, ...safe } });
    const row = document.querySelector('[data-home-need="s"]')!;
    expect(row.querySelector('[data-home-allow]')).not.toBeNull();
    await new Promise((r) => setTimeout(r, APPROVALS.armMs + 50)); // the list just took its shape: the buttons rest for the arming window
    await user.click(within(row as HTMLElement).getByRole('button', { name: B.allow }));
    // The same flow as the approval card: a safe Allow waits out its Undo window before it is sent, and Undo is right there.
    expect(within(row as HTMLElement).getByRole('status')).toHaveTextContent(B.allowed);
    expect(within(row as HTMLElement).getByRole('button', { name: B.undo })).toBeInTheDocument();
    expect(host.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
  });

  it('a request that needs care has no Allow here: Review opens the chat', () => {
    const care = waiting('r', 'serious');
    renderWithIdx(<NewChatDeck />, { state: { projects, ...care } });
    const row = document.querySelector('[data-home-need="r"]')!;
    expect(row.querySelector('[data-home-allow]')).toBeNull();
    expect(row.querySelector('[data-home-review]')).not.toBeNull();
    expect(row.querySelector('[data-home-deny]')).not.toBeNull();
  });

  it('with no project and nothing running it teaches what the page is for, with one step', () => {
    renderWithIdx(<NewChatDeck />, { state: { projects: {}, sessions: {} } });
    expect(screen.getByText(B.teach.title)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: B.teach.action })).toBeInTheDocument();
    expect(document.querySelector('[data-home-board]')).toBeNull();
  });

  it('a terminal-only agent draft gets no starters; with projects and nothing else there is no board', () => {
    renderWithIdx(<NewChatDeck starters={false} />, { state: { projects, sessions: {} } });
    expect(document.querySelector('[data-deck-starters]')).toBeNull();
    expect(document.querySelector('[data-home-board]')).toBeNull();
  });
});
