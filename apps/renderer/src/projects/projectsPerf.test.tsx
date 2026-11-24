import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RECALL } from '#config';
import type { RecallHit } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectsPage } from './ProjectsPage';

/** ticket 1165: the largest seeded set (500 projects, 3000 chats, 5000 past chats): each tab opens fast and only the rows near the viewport are in the DOM. */
const NOW = Date.now();
const N = 500;
const projects = Object.fromEntries(Array.from({ length: N }, (_, i) => [`p${i}`, makeProject({ id: `p${i}`, name: `project-${i}`, kind: 'repo', path: `/code/project-${i}`, lastOpenedAt: NOW - i * 1000 })]));
const sessions = Object.fromEntries(Array.from({ length: N * 6 }, (_, i) => [`s${i}`, makeSession({ id: `s${i}`, projectId: `p${i % N}`, title: `Chat ${i}`, lastEventAt: NOW - i * 500, status: i % 17 === 0 ? 'working' : 'idle' })]));
const past = (from: number, n: number): RecallHit[] => Array.from({ length: n }, (_, i) => ({
  id: String(5000 - from - i), cli: RECALL_CLIS_LIST[(from + i) % 6]!, nativeId: `n${from + i}`, title: `Past ${from + i}`, folder: `/code/project-${(from + i) % N}`, startedAt: NOW - (from + i) * 60_000, updatedAt: NOW - (from + i) * 30_000, agent: false,
  seq: 0, role: 'user' as const, snippet: '', matches: [], hits: 0, ts: 0, repeats: [],
}));
const RECALL_CLIS_LIST = ['claude', 'codex', 'gemini', 'grok', 'cursor', 'antigravity'] as const;
const BUDGET_MS = 1000; // jsdom is several times slower than the app; this catches an accidental O(n) DOM, not a few frames

describe('Projects at scale (ticket 1165)', () => {
  it('Projects tab: 500 projects render a window of rows, quickly', async () => {
    const t0 = performance.now();
    renderWithIdx(<ProjectsPage />, { state: { recentLoad: { status: 'ready', error: null }, projects, sessions } });
    await screen.findByRole('table', { name: 'Projects' });
    const ms = performance.now() - t0;
    const list = document.querySelector('[data-projects-table] [data-virtual]')!;
    expect(Number(list.getAttribute('data-total'))).toBeGreaterThanOrEqual(N);
    expect(Number(list.getAttribute('data-rendered'))).toBeLessThan(60);
    console.info(`projects tab, ${N} projects / ${N * 6} chats: ${ms.toFixed(0)} ms (jsdom)`);
    expect(ms).toBeLessThan(BUDGET_MS * 3);
  });

  it('Past chats tab: the first page of a 5000-chat index shows at once; rows stay windowed', async () => {
    localStorage.setItem(RECALL.page.viewKey, 'newest'); // ticket 1405: By folder is the default; this measures the one long list
    const client = createFakeHost({ 'recall.status': () => ({ enabled: true, state: 'ready', chats: 5000, messages: 1, bytes: 1, lastPassAt: NOW, unreadable: [] }), 'recall.recent': () => past(0, 50) } as never);
    const t0 = performance.now();
    const { user } = renderWithIdx(<ProjectsPage />, { state: { recentLoad: { status: 'ready', error: null }, projects, sessions: {} }, client });
    await user.click(screen.getByTestId('projects-tab-chats'));
    await user.click(screen.getByRole('radio', { name: 'Saved on this Mac' }));
    await waitFor(() => expect(screen.getAllByTestId('past-chat-row').length).toBeGreaterThan(0));
    const ms = performance.now() - t0;
    expect(screen.getAllByTestId('past-chat-row').length).toBeLessThan(60);
    console.info(`past chats tab, first page of 5000: ${ms.toFixed(0)} ms (jsdom)`);
    expect(ms).toBeLessThan(BUDGET_MS * 3);
  });

  it('Archived tab: opens with a large archive within the budget', async () => {
    const entries = Array.from({ length: 800 }, (_, i) => makeProject({ id: `a${i}`, name: `old-${i}`, kind: 'repo', path: `/old/${i}`, archived: true, archivedAt: NOW - i * 1000 } as never));
    const client = createFakeHost({ 'project.list': () => entries, 'session.list': () => [], 'settings.get': () => ({ sandboxCleanupDays: 14 }) as never });
    const t0 = performance.now();
    const { user } = renderWithIdx(<ProjectsPage />, { state: { recentLoad: { status: 'ready', error: null }, projects: {}, sessions: {} }, client });
    await user.click(screen.getByTestId('projects-tab-chats'));
    await user.click(screen.getByRole('radio', { name: /^Archived/ }));
    await screen.findByRole('table', { name: 'Archived items' });
    const ms = performance.now() - t0;
    console.info(`archived tab, 800 archived projects: ${ms.toFixed(0)} ms (jsdom)`);
    expect(ms).toBeLessThan(BUDGET_MS * 3);
  });
});
