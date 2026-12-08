import { act } from '@testing-library/react';
import { Profiler } from 'react';
import { appendFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_NAV } from '../store/nav';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { Sidebar } from './Sidebar';

/*
 * IDX-1676: the sidebar at the owner's scale (60 open projects, 3,000 chats). One message arriving in one chat (the session's last-activity time moves, a
 * message row is appended) must not cost a re-render of every row. Times go to PERF_OUT when set; the budgets are loose (they catch a return of the
 * per-row-per-change shape, which was 10x and more, not machine noise).
 */
/** Counts how many times the app walks every chat (`Object.values(sessions)` and the like). A walk per project row per change is the shape this guards against. */
let walks = 0;
const counted = <T extends object>(o: T): T => new Proxy(o, { ownKeys(t) { walks++; return Reflect.ownKeys(t); } });
const now = Date.now();
let renderMs = 0; let commits = 0;
beforeEach(() => { usePrefs.setState({ ...DEFAULT_PREFS }); });
const PROJECTS = 60; const PER = 50;
function seed() {
  const projects: Record<string, ReturnType<typeof makeProject>> = {}; const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  for (let p = 0; p < PROJECTS; p++) {
    projects[`p${p}`] = makeProject({ id: `p${p}`, name: `project-${p}`, kind: 'repo', path: `/code/p${p}` });
    for (let i = 0; i < PER; i++) sessions[`p${p}-${i}`] = makeSession({ id: `p${p}-${i}`, projectId: `p${p}`, title: `Chat ${p} ${i}`, lastEventAt: now - i * 60_000, lastActivityAt: now - i * 60_000 });
  }
  return { projects, sessions };
}
it('60 projects x 50 chats: first render and one new message', () => {
  const { projects, sessions } = seed();
  const ids = Object.keys(projects);
  const t0 = performance.now();
  const { store } = renderWithIdx(<Profiler id="sb" onRender={(_i, _ph, actual) => { renderMs += actual; commits++; }}><Sidebar /></Profiler>, { state: {
    recentLoad: { status: 'ready', error: null }, activeProjectId: 'p0', windowProjectIds: ids, activeSessionByProject: { p0: 'p0-0' },
    nav: { ...DEFAULT_NAV, expanded: ids }, sessions: counted(sessions), projects,
  } });
  const first = performance.now() - t0;
  const rows = document.querySelectorAll('[data-chat-row]').length;
  const walksFirst = walks;
  const times: number[] = []; renderMs = 0; commits = 0; walks = 0;
  for (let k = 0; k < 8; k++) {
    const id = `p${(k * 7) % PROJECTS}-${k % 5}`;
    const t = performance.now();
    act(() => store.setState((s) => ({
      sessions: counted({ ...s.sessions, [id]: { ...s.sessions[id]!, lastEventAt: now + k * 1000, lastActivityAt: now + k * 1000, status: k % 2 ? 'working' : 'idle' } }),
      messages: { ...s.messages, [id]: [...(s.messages[id] ?? []), makeMessage({ id: `m${k}`, sessionId: id, ts: now + k, role: 'assistant', parts: [textPart(`reply ${k}`)] })] },
    })));
    times.push(performance.now() - t);
  }
  const med = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
  if (process.env.PERF_OUT) appendFileSync(process.env.PERF_OUT, `sidebar60x50 rows=${rows} first_render_ms=${first.toFixed(0)} new_message_median_ms=${med.toFixed(1)} worst_ms=${Math.max(...times).toFixed(1)} walks_first_render=${walksFirst} walks_per_update=${(walks / 8).toFixed(1)} react_ms_per_update=${(renderMs / 8).toFixed(1)} commits_per_update=${(commits / 8).toFixed(1)}\n`);
  expect(rows).toBeGreaterThan(10);
  expect(rows).toBeLessThan(PROJECTS * PER);
  // Measured 8 Dec 2026 on origin/dev: 639 walks on first render and 609 per message (every project row walked every chat, twice per change); after IDX-1676:
  // 84 and 23.5 (one walk per project when its row mounts, then a few per change). The budgets sit between: they fail when the per-project walk returns.
  expect(walksFirst).toBeLessThan(PROJECTS * 2);
  expect(walks / 8).toBeLessThan(40);
}, 120_000);
