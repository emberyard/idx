import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import { useAccountMeta } from '../src/accounts/meta';
import type { Message, Part } from '../src/host/rpc';
import { usePaneStore } from '../src/panes/paneStore';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';

/**
 * ticket 1599: step rows (one shape, three marks, raw command once) and the one status line above the message box, on the real app.
 * Fixture text only; the commands are invented for the picture.
 */
const ROOT = '/private/tmp/idx-lab/site';
const SCRIPT = 'pnpm check:pr --no-fetch\n# the checks below run after the build\nfor f in a b; do echo "$f"; done';
const FAIL_OUT = 'Exit code 1\nPASS  icons + focus-ring rules\nPASS  README version matches package.json\nFAILED (3)  total 614.6s\nCommand failed with exit code 1';

type Scene = 'rows' | 'line';

function messages(now: number, scene: Scene): Message[] {
  const t = (min: number) => now - min * 60_000;
  const a = (id: string, parts: Part[], ts: number) => makeMessage({ id, sessionId: 's1', role: 'assistant', ts, parts });
  const sys = (id: string, parts: Part[], ts: number) => makeMessage({ id, sessionId: 's1', role: 'system', ts, parts });
  const call = (id: string, name: string, input: unknown): Part => ({ type: 'tool_use', id, name, input } as Part);
  const result = (id: string, output: string, isError = false): Part => ({ type: 'tool_result', id, output, isError } as Part);
  const task = (over: Record<string, unknown>): Part => ({ type: 'task', background: true, startedAt: t(3), ...over } as Part);
  const rows: Message[] = [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: t(9), parts: [textPart('Run the project checks and tell me what failed.')] }),
    a('a1', [
      { type: 'thinking', text: 'The checks need a clean build first. I will search, read the config, then run them.' } as Part,
      call('g1', 'Grep', { pattern: 'check:pr', path: `${ROOT}/package.json` }), result('g1', 'package.json:14:  "check:pr": "node scripts/check-pr.mjs"'),
      call('r1', 'Read', { file_path: `${ROOT}/scripts/check-pr.mjs` }), result('r1', '     1\timport x from "y";'),
      call('b1', 'Bash', { command: 'pnpm check:pr --no-fetch', description: 'Run the project checks' }), result('b1', FAIL_OUT, true),
      call('b2', 'Bash', { command: SCRIPT, description: '', run_in_background: true }), result('b2', 'Command running in background with ID: bg2'),
      call('ag1', 'Agent', { description: 'Helper B', subagent_type: 'Explore', prompt: 'Typecheck the work rows' }),
    ], t(8)),
    sys('task:b2', [task({ taskId: 'bg2', toolUseId: 'b2', taskType: 'local_bash', description: SCRIPT, status: 'completed', endedAt: t(2), durationMs: 51_000, detached: true, exitUnknown: true })], t(7)),
    sys('job-ended:task:b2', [{ type: 'notice', kind: 'task_done', taskId: 'bg2', title: 'Background job ended: pnpm check:pr', tone: 'info', detail: 'Its exit code is not known: it ran in the background, so only its end can be seen. Last output: 0.1s / PASS README version matches package.json / FAILED (3) total 614.6s / Command failed with exit code 1 / EXIT 1' } as Part], t(2)),
    sys('task:ag1', [task({ taskId: 'h1', toolUseId: 'ag1', taskType: 'local_agent', description: 'Helper B', subagentType: 'Explore', status: 'running', startedAt: t(5) })], t(7)),
    ...[1, 2, 3].map((n) => sys(`task:hc${n}`, [task({ taskId: `hc${n}`, taskType: 'local_bash', description: `pnpm exec vitest run part-${n}`, status: 'completed', parentTaskId: 'h1', endedAt: t(2) })], t(4))),
    ...[1, 2, 3].map((n) => sys(`hn${n}`, [{ type: 'notice', kind: 'task_done', taskId: `hc${n}`, title: 'Background task finished', tone: 'info', detail: 'Background command "x" completed (exit code 0)' } as Part], t(3))),
    ...(scene === 'line' ? [
      sys('task:j1', [task({ taskId: 'j1', taskType: 'local_bash', description: 'pnpm dev', status: 'running' })], t(2)),
      sys('task:j2', [task({ taskId: 'j2', taskType: 'local_bash', description: 'tail -f build.log', status: 'running' })], t(2)),
    ] : []),
    a('a2', [textPart('One check failed: the project checks exited with code 1 (3 failures). The background job also failed.')], t(1)),
  ];
  return rows;
}

function build(scene: Scene) {
  installCapturePreload();
  usePrefs.getState().update({ firstRunSeen: true, detailLevel: 'normal', bypassNoticeDismissed: true, permissionsIntroSeen: true });
  const now = Date.now();
  const project = makeProject({ id: 'p1', name: 'Site', path: ROOT, kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const claude = makeProfile({ id: 'personal', label: 'Account A', provider: 'claude', kind: 'claude-subscription' });
  const s1 = makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', model: 'fable', title: 'Project checks', status: scene === 'line' ? 'working' : 'idle', permissionMode: 'bypass', createdAt: now - 9 * 60_000, updatedAt: now - 20_000, lastEventAt: now - 20_000, lastActivityAt: now });
  useAccountMeta.setState({ loaded: true, details: { personal: { plan: 'Max', email: 'a@example.com' } },
    usage: { personal: { accountId: 'personal', updatedAt: now - 120_000, windows: [{ id: 'seven_day', percent: 80, resetsAt: now + 30 * 60 * 60_000 }] } } } as never);
  usePaneStore.setState({ byChat: {}, hidden: {}, sizes: {} });
  const m = messages(now, scene);
  const host = createFakeHost({
    'project.list': () => [project], 'profile.list': () => [claude], 'session.list': () => [s1],
    'session.messages': () => ({ messages: m, pendingPermissions: [] }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: true, activeSessionByProject: { p1: 's1' }, rightPanel: 'closed', windowRole: 'detached', nav: { ...DEFAULT_NAV, expanded: ['p1'] } } } as never],
    'attention.list': () => [],
  });
  const store = createIdxStore('w1', {
    connection: 'open', projects: { p1: project }, profiles: [claude], windowProjectIds: ['p1'], activeProjectId: 'p1',
    sessions: { s1 }, activeSessionByProject: { p1: 's1' }, nav: { ...DEFAULT_NAV, expanded: ['p1'] },
    messages: { s1: m }, messagesLoad: { s1: { status: 'ready', error: null } }, permissions: {}, attention: [], sidebarOpen: false, view: 'chat',
    rightPanel: { open: false, tab: 'info' }, draft: { model: 'fable', mode: 'bypass', profileId: 'personal' },
  });
  return { host, store };
}

export function StepRowsScene({ scene = 'rows' }: { scene?: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      boot.store.setState({ view: 'chat', activeProjectId: 'p1', sidebarOpen: false });
      // Open the work block and the failed command so the three parts show.
      window.setTimeout(() => {
        document.querySelectorAll<HTMLElement>('[data-work-row] [data-work-head] button').forEach((b) => { if (b.getAttribute('aria-expanded') === 'false') b.click(); });
        window.setTimeout(() => {
          document.querySelectorAll<HTMLElement>('[data-tool-step="Bash"] button[aria-expanded="false"]').forEach((b) => b.click());
          document.querySelectorAll<HTMLElement>('[data-job-end] button[aria-expanded="false"]').forEach((b) => b.click());
          setReady(true);
        }, 400);
      }, 900);
    };
    put();
    return boot.store.subscribe(put);
  }, [boot]);
  return (
    <div className="fixed inset-0 bg-background text-foreground" data-lab-scene="step-rows" data-lab-ready={ready ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
