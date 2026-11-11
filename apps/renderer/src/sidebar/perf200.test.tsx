import { act } from '@testing-library/react';
import { appendFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_NAV } from '../store/nav';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { Sidebar } from './Sidebar';

/*
 * IDX-1183 (R2A2): the sidebar is on the hot path (one list of rows). This renders 200 chat rows (two open projects x 100 chats) and one status
 * change on a row, and logs the times so the job report can quote them before (origin/dev) and after. The limit is loose: it catches a 10x slip, not noise.
 */
const now = Date.now();
beforeEach(() => { usePrefs.setState({ ...DEFAULT_PREFS, chatListPerProject: 100 }); });
it('200 chat rows render and re-render fast', () => {
  const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  for (const p of ['p1', 'p2']) for (let i = 0; i < 100; i++) sessions[`${p}-${i}`] = makeSession({ id: `${p}-${i}`, projectId: p, title: `Chat ${p} ${i}`, lastEventAt: now - i * 60_000, lastActivityAt: now - i * 60_000 });
  const t0 = performance.now();
  const { store } = renderWithIdx(<Sidebar />, { state: {
    recentLoad: { status: 'ready', error: null }, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'p1-0' },
    nav: { ...DEFAULT_NAV, expanded: ['p1', 'p2'] }, sessions,
    projects: { p1: makeProject({ id: 'p1', name: 'one', kind: 'repo', path: '/a' }), p2: makeProject({ id: 'p2', name: 'two', kind: 'repo', path: '/b' }) },
  } });
  const first = performance.now() - t0;
  const rows = document.querySelectorAll('[data-chat-row]').length;
  const t1 = performance.now();
  for (let k = 0; k < 5; k++) act(() => store.setState((s) => ({ sessions: { ...s.sessions, 'p1-5': { ...s.sessions['p1-5']!, status: k % 2 ? 'working' : 'idle' } } })));
  const update = (performance.now() - t1) / 5;
  if (process.env.PERF_OUT) appendFileSync(process.env.PERF_OUT, `rows=${rows} first_render_ms=${first.toFixed(0)} update_ms=${update.toFixed(1)}\n`);
  expect(rows).toBeGreaterThanOrEqual(10);
  expect(rows).toBeLessThan(200);
  expect(first).toBeLessThan(8000);
});
