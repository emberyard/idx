import { PROJECTS_PAGE } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatDeck } from './NewChatDeck';

const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) };
const chat = (id: string, title: string, agoMs: number, over: Record<string, unknown> = {}) => makeSession({ id, projectId: 'p1', title, titleSource: 'user', lastEventAt: now - agoMs, lastActivityAt: now - agoMs, ...over });
const waiting = (id: string) => ({
  sessions: { [id]: chat(id, 'Push the branch', 60_000, { status: 'needs_you' }) },
  permissions: { [id]: [makePermission({ id: `p-${id}`, sessionId: id, tool: 'Bash', input: { command: 'git push' }, ts: now - 60_000, risk: { level: 'caution', reason: 'Sends commits' } })] },
  attention: [{ sessionId: id, projectId: 'p1', kind: 'permission', since: now - 60_000 }] as never,
});

describe('design v5: the New chat page under the box is ONE section, Recent', () => {
  it('shows Recent and nothing else: no starters, no "Start in" chips, no summary line, none of the three blocks', () => {
    const w = waiting('a');
    const sessions = { ...w.sessions, b: chat('b', 'Release notes', 120_000), c: chat('c', 'Rewrite the inbox', 30_000, { status: 'working' }) };
    renderWithIdx(<NewChatDeck />, { state: { projects, sessions, permissions: w.permissions, attention: w.attention } });
    expect(screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeInTheDocument();
    expect(document.querySelector('[data-deck-starters]')).toBeNull();
    expect(document.querySelector('[data-deck-places]')).toBeNull();
    expect(screen.queryByText(/need you · \d+ working/)).toBeNull();
    for (const name of ['Needs you', 'Working now', 'Recent results']) expect(screen.queryByRole('region', { name })).toBeNull();
    expect(document.querySelectorAll('[data-recent-chats]')).toHaveLength(1);
  });

  it('rows needing you come first, then working, then failed, then the finished by time; each says its state and one line', () => {
    const w = waiting('a');
    const sessions = {
      ...w.sessions,
      old: chat('old', 'Older finish', 9 * 3_600_000),
      fin: chat('fin', 'Fresh finish', 5 * 60_000),
      bad: chat('bad', 'Broken build', 20 * 60_000, { status: 'error', lastError: 'Stopped: tests failed, 3 of 412. More words.' }),
      run: chat('run', 'Rewrite the inbox', 30_000, { status: 'working' }),
    };
    renderWithIdx(<NewChatDeck />, { state: { projects, sessions, permissions: w.permissions, attention: w.attention } });
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-recent-chat]'));
    expect(rows.map((r) => r.dataset.recentChat)).toEqual(['a', 'run', 'bad', 'fin', 'old']);
    expect(rows.map((r) => r.dataset.recentState)).toEqual(['needs', 'working', 'failed', 'done', 'done']);
    expect(rows[0]).toHaveTextContent('git push');
    expect(rows[2]).toHaveTextContent('Stopped: tests failed, 3 of 412.');
    expect(rows[2]).not.toHaveTextContent('More words');
    expect(rows[1]).toHaveTextContent(PROJECTS_PAGE.recentWorking);
  });

  it('lists at most five rows, and "All chats" is at the right of the label', async () => {
    const sessions = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`c${i}`, chat(`c${i}`, `Chat ${i}`, (i + 1) * 60_000)]));
    const { user, store } = renderWithIdx(<NewChatDeck />, { state: { projects, sessions } });
    expect(document.querySelectorAll('[data-recent-chat]')).toHaveLength(PROJECTS_PAGE.recentMax);
    await user.click(within(screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading })).getByText(PROJECTS_PAGE.recentAll));
    expect(store.getState().view).toBe('chats');
  });

  it('with no chats at all the section is absent: no heading, no empty-state sentence', () => {
    renderWithIdx(<NewChatDeck />, { state: { projects, sessions: {} } });
    expect(screen.queryByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeNull();
    expect(document.querySelector('[data-home-board]')).toBeNull();
    expect(document.body.textContent?.trim()).toBe('');
  });
});
