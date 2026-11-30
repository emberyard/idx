import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { useAccountMeta } from '../src/accounts/meta';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient } from '../src/host/rpc';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';

let preloadReady = false;

/**
 * The left side of the window, as the people who use it see it: four projects (one open, the others folded), a pinned chat, chats that run, wait, failed and rest,
 * chats with no project, and the bell open with two requests (one low-risk approval that needs care to answer, one stopped chat).
 */
function build(): { host: HostClient; store: IdxStore } {
  if (!preloadReady) { installCapturePreload(); preloadReady = true; }
  usePrefs.getState().update({ firstRunSeen: true, permissionsIntroSeen: true, bypassNoticeDismissed: true });
  const now = Date.now();
  const ago = (min: number) => now - min * CAPTURE_FIXTURE.minuteMs;
  const proj = (id: string, name: string, opened: number) => makeProject({ id, name, path: `/private/tmp/idx-lab/${name.toLowerCase().replace(/\W+/g, '-')}`, kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: ago(opened) });
  const projects: Record<string, ReturnType<typeof proj>> = { p1: proj('p1', 'Outreach console', 1), p2: proj('p2', 'Stenograph', 20), p3: proj('p3', 'gpu-inference-testings', 90), p4: proj('p4', 'Universal tool', 120), p9: proj('p9', 'Old experiments', 9000) };
  const quickTitles = ['Jungley animals group sticker spam', 'AirPods Max 2 voice distortion', 'Can you control my browser and click through the form', 'System hanging investigation', 'Plan the Lisbon trip', 'Shell alias for git worktrees'];
  quickTitles.forEach((t, i) => { projects[`q${i}`] = makeProject({ id: `q${i}`, name: t, path: `/private/tmp/idx-lab/quick-${i}`, kind: 'sandbox', createdAt: now - (i + 1) * 3 * CAPTURE_FIXTURE.hourMs, lastOpenedAt: ago(200 + i) }); });
  const claude = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
  const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok' as never, kind: 'grok-default' as never });
  type St = 'working' | 'needs_you' | 'error' | 'done' | 'idle';
  const rows: Array<[string, string, string, St, number, Partial<Parameters<typeof makeSession>[0]>?]> = [
    ['r0', 'p1', 'active-work', 'idle', 30, { pinned: true }],
    ['r1', 'p1', 'Reply drafts for warm leads', 'working', 1],
    ['r2', 'p1', 'Follow-up plan, 49 accepts', 'needs_you', 3, { profileId: 'gemini', kind: 'gemini' }],
    ['r3', 'p1', 'Ledger sync is double counting', 'error', 9, { profileId: 'grok', kind: 'grok' }],
    ['s1', 'p2', 'Identity pooling on 25 videos', 'working', 2],
    ['s2', 'p2', 'Why the scorer drifts after 40 min', 'idle', 40],
    ['g1', 'p3', 'Throughput on the new GPU box', 'idle', 70],
    ['u1', 'p4', 'Rename the shared wrapper', 'idle', 300],
    ['u2', 'p4', 'Fix the broken RSS feed', 'done', 500],
    // The recents run on different agents so the mark column shows five marks.
    ...quickTitles.map((t, i): [string, string, string, St, number, Partial<Parameters<typeof makeSession>[0]>?] => [`qq${i}`, `q${i}`, t, 'idle', 200 + i, [{}, { kind: 'cursor' }, { kind: 'opencode' }, { kind: 'kimi' }, { profileId: 'gemini', kind: 'gemini' }, { profileId: 'grok', kind: 'grok' }][i] as never]),
    ...Array.from({ length: 76 }, (_, i): [string, string, string, St, number] => [`o${i}`, 'p9', `Old chat ${i + 1}`, 'done', 60 * 24 * (3 + i)]),
  ];
  const sessions = rows.map(([id, projectId, title, status, min, extra]) => makeSession({
    id, projectId, title, status, profileId: 'personal', kind: 'claude', titleSource: 'user',
    createdAt: ago(min + 5), updatedAt: ago(min), lastEventAt: ago(min), lastActivityAt: ago(min), ...(extra ?? {}),
  }));
  const permission = makePermission({ id: 'pr2', sessionId: 'r2', tool: 'Bash', input: { command: 'node send.mjs --batch followup-21nov --limit 12' }, title: 'Send 12 follow-up messages from your account?', ts: ago(3), risk: { level: 'safe', reason: 'Sends messages as you' } });
  const attention = [
    { sessionId: 'r2', projectId: 'p1', kind: 'permission', since: ago(3) },
    { sessionId: 'r3', projectId: 'p1', kind: 'error', since: ago(9), summary: 'Stopped: tests failed, 3 of 412. Wants to know whether to revert.' },
  ] as never;
  const user = makeMessage({ id: 'u1', sessionId: 'r1', role: 'user', parts: [textPart('Two people replied yesterday and are going cold. Draft replies in my voice, short, and tell me which one matters more.')], ts: ago(2) });
  const reply = makeMessage({ id: 'a1', sessionId: 'r1', role: 'assistant', parts: [textPart('Arnav matters more. He asked for the public link and a comparison with Prismor, and you told him the end of the month.')], ts: ago(1) });
  const limit = (id: string, percent: number) => ({ accountId: id, updatedAt: ago(2), check: { at: ago(2), source: 'sdk-usage', basis: 'measured', ok: true }, windows: [{ id: 'seven_day', percent, resetsAt: now + 3 * CAPTURE_FIXTURE.hourMs }] }) as never;
  useAccountMeta.setState({
    loaded: true,
    details: { personal: { plan: 'Max' }, grok: { plan: 'SuperGrok' } },
    usage: { personal: limit('personal', 74), grok: limit('grok', 1) },
  });
  const ids = ['p1', 'p2', 'p3', 'p4'];
  const active = { p1: 'r1', p2: 's1', p3: 'g1', p4: 'u1' };
  const nav = { ...DEFAULT_NAV, expanded: ['p1'], otherOpen: true };
  const host = createFakeHost({
    'project.list': () => Object.values(projects),
    'profile.list': () => [claude, gemini, grok],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: 2226, height: 1252 }, projectIds: ids, activeProjectId: 'p1', layout: { sidebarOpen: true, activeSessionByProject: active, rightPanel: 'closed', windowRole: 'detached', nav } } as never],
    'session.list': () => sessions,
    'session.messages': () => ({ messages: [user, reply], pendingPermissions: [] }),
    'attention.list': () => attention,
  });
  const store = createIdxStore('w1', {
    connection: 'open', projects, profiles: [claude, gemini, grok], windowProjectIds: ids, activeProjectId: 'p1',
    sessions: Object.fromEntries(sessions.map((x) => [x.id, x])), activeSessionByProject: active, nav,
    permissions: { r2: [permission] }, attention, sidebarOpen: true, view: 'chat',
    messages: { r1: [user, reply] }, messagesLoad: { r1: { status: 'ready', error: null } },
    draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

export function V5Left({ bell = true, pane = false }: { bell?: boolean; pane?: boolean }): ReactNode {
  const [boot] = useState(build);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      boot.store.setState({ view: 'chat', activeProjectId: 'p1', ...(pane ? { rightPanel: { open: true, tab: 'browser' } as never } : {}) });
      window.setTimeout(() => {
        if (bell) {
          // The bell, once it is mounted.
          const id = window.setInterval(() => {
            const el = document.querySelector<HTMLElement>('[data-testid="attention-bell"]');
            if (!el) return;
            window.clearInterval(id);
            el.click();
            window.setTimeout(() => setReady(true), 500);
          }, 150);
        } else setReady(true);
      }, 700);
    };
    put();
    return boot.store.subscribe(put);
  }, [boot, bell, pane]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene="v5-left" data-lab-ready={ready ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
