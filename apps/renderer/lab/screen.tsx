import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { useAccountMeta } from '../src/accounts/meta';
import { installCapturePreload, type CapturePreloadOpts } from '../harness/preloadStub';
import type { UpdateStatus } from '../src/host/preload';
import type { HostClient, Permission } from '../src/host/rpc';
import type { IdxStore } from '../src/store/store';
import { createIdxStore } from '../src/store/store';
import { noteSignals } from '../src/store/liveSignal';
import { useSnoozePicker } from '../src/store/useSnooze';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';

export type LabScene =
  | 'new-chat'
  | 'answer'
  | 'work'
  | 'approval-safe'
  | 'approval-caution'
  | 'approval-serious'
  | 'settings'
  | 'appearance'
  | 'sidebar'
  | 'model'
  | 'usage'
  | 'bypass'
  | 'hold-long'
  | 'hold-short'
  | 'labs'
  | 'turn-empty'
  | 'quiet'
  | 'remove'
  | 'chat-options'
  | 'age'
  | 'snooze'
  | 'question'
  | 'mcp'
  | 'no-cli'
  | 'sign-in'
  | 'cli-crashed'
  | 'reconnecting'
  | 'update-available'
  | 'update-downloading'
  | 'update-failed'
  | 'permissions-drift'
  | 'rate-limit'
  | 'offline'
  | 'recovered'
  | 'empty';

const RISK = {
  'approval-safe': { level: 'safe' as const, reason: 'Reads a file' },
  'approval-caution': { level: 'caution' as const, reason: 'Installs packages' },
  'approval-serious': { level: 'serious' as const, reason: 'Deletes the build folder' },
  'hold-long': { level: 'serious' as const, reason: 'Deletes the build folder' },
  'hold-short': { level: 'serious' as const, reason: 'Deletes the build folder' },
};

/** Present once the unhappy path is actually on screen (the reconnect pill waits out its quiet window). */
const MARKER: Partial<Record<LabScene, string>> = {
  'no-cli': '[data-testid="first-run-missing"]',
  'sign-in': '[data-start-failure]',
  'cli-crashed': '[data-stop-card]',
  reconnecting: '[data-reconnect]',
  'update-available': '[data-testid="update-footer"]',
  'update-downloading': '[data-testid="update-footer"]',
  'update-failed': '[data-testid="update-footer"]',
  'permissions-drift': '[data-perm-drift]',
  'rate-limit': '[data-testid="limit-banner"]',
  offline: '[data-stop-card]',
  recovered: '[data-repaired]',
  empty: '[data-testid="home-next"]',
};

const HOME: ReadonlySet<LabScene> = new Set(['no-cli', 'empty']);
const SETTINGS = new Set<LabScene>(['settings', 'appearance', 'labs']);
const LONG_COMMAND = 'rm -rf ./build ./dist ./coverage .turbo node_modules/.cache && echo cleaned';
const NOTES = ['Calmer empty states.', 'A quieter update line.'];

function viewFor(scene: LabScene): 'settings' | 'projects' | 'home' | 'chat' {
  if (SETTINGS.has(scene)) return 'settings';
  if (scene === 'remove') return 'projects';
  if (scene === 'quiet' || HOME.has(scene)) return 'home';
  return 'chat';
}

function sectionFor(scene: LabScene): 'appearance' | 'labs' | 'general' {
  if (scene === 'appearance') return 'appearance';
  if (scene === 'labs') return 'labs';
  return 'general';
}

const questionPermission = (now: number): Permission => makePermission({
  id: 'permq', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs,
  input: {
    questions: [
      { question: 'Which port?', header: 'Port', multiSelect: false, options: [{ label: '3000', description: 'The usual dev server' }, { label: '8080', description: 'The other one' }] },
      { question: 'Which checks?', header: 'Checks', multiSelect: true, options: [{ label: 'Types', description: 'tsc' }, { label: 'Tests', description: 'vitest' }] },
    ],
  },
});
const mcpPermission = (now: number): Permission => makePermission({
  id: 'permm', sessionId: 's1', tool: 'mcp-elicitation', ts: now - CAPTURE_FIXTURE.fortyFiveSecMs,
  elicitation: {
    serverName: 'calendar', message: 'When should this run?', mode: 'form',
    requestedSchema: {
      type: 'object',
      required: ['when', 'count', 'room'],
      properties: {
        when: { type: 'string', format: 'date', title: 'Day' },
        count: { type: 'integer', title: 'How many', minimum: 1, maximum: 9 },
        room: { type: 'string', title: 'Room', enum: ['Oak', 'Elm'] },
      },
    },
  },
});

function updateFor(scene: LabScene): UpdateStatus {
  if (scene === 'update-available') return { state: 'available', version: '0.1.90', replaces: '0.1.85', notes: NOTES };
  if (scene === 'update-downloading') return { state: 'downloading', version: '0.1.90', percent: 42, replaces: '0.1.85', notes: NOTES };
  if (scene === 'update-failed') return { state: 'error', version: '0.1.90', message: 'the connection dropped' };
  return { state: 'idle' };
}

function preloadFor(scene: LabScene): CapturePreloadOpts {
  return {
    update: updateFor(scene),
    permissions: scene === 'permissions-drift'
      ? [{ id: 'fullDisk', status: 'denied' }, { id: 'accessibility', status: 'denied' }]
      : [],
  };
}

function build(scene: LabScene): { host: HostClient; store: IdxStore } {
  installCapturePreload('prod', preloadFor(scene));
  const now = Date.now();
  const home = HOME.has(scene);
  const recoveredScene = scene === 'recovered';
  const agy = scene === 'chat-options';
  const project = makeProject({ id: 'p1', name: 'Repo', path: '/private/tmp/idx-lab/repo', kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const profile = agy
    ? makeProfile({ id: 'personal', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-google' })
    : makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const geminiProfile = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
  const profiles = recoveredScene ? [profile, geminiProfile] : [profile];
  const fresh = scene === 'new-chat' || scene === 'sign-in';
  const crashed = scene === 'cli-crashed';
  const offline = scene === 'offline';
  const errored = scene === 'sign-in' || crashed || offline;
  const running = scene === 'turn-empty' || scene === 'quiet';
  const lastError = scene === 'sign-in'
    ? 'Not signed in. Run claude once in a terminal.'
    : crashed
      ? 'Process exited with code 1\npanic: runtime error: index out of range\ngoroutine 1 [running]:\nmain.main()'
      : offline
        ? 'fetch failed while sending the turn'
        : undefined;
  const session = makeSession({
    id: 's1', projectId: 'p1', profileId: recoveredScene ? 'gem' : 'personal', title: scene === 'recovered' ? 'Recovered chat' : 'Composer',
    kind: recoveredScene || agy ? 'gemini' : 'claude',
    ...(recoveredScene ? { model: 'gemini-2.5-pro' } : {}),
    permissionMode: scene === 'bypass' ? 'bypass' : 'accept-edits',
    status: errored ? 'error' : running ? 'working' : 'idle',
    ...(lastError ? { lastError } : {}),
    createdAt: now - CAPTURE_FIXTURE.hourMs,
    updatedAt: scene === 'quiet' ? now - CAPTURE_FIXTURE.hourMs : now - CAPTURE_FIXTURE.minuteMs,
    lastEventAt: scene === 'quiet' ? now - CAPTURE_FIXTURE.hourMs : now - CAPTURE_FIXTURE.minuteMs,
  });
  const user = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Make the message box flat and keep the time on the row.')], ts: now - CAPTURE_FIXTURE.twoMinMs });
  const assistant = makeMessage({
    id: 'a1', sessionId: 's1', role: 'assistant',
    parts: [
      { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } },
      { type: 'tool_result', id: 't1', output: 'Tests passed', isError: false },
      textPart('The time stays on the row. The box is an opaque field.'),
    ] as never,
    ts: now - CAPTURE_FIXTURE.minuteMs,
  });
  const repeated = 'The time stays on the row. The box is an opaque field.';
  const recovered = [
    user,
    makeMessage({
      id: 'a1', sessionId: 's1', role: 'assistant',
      parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }, textPart(repeated)] as never,
      ts: now - CAPTURE_FIXTURE.twoMinMs,
    }),
    makeMessage({ id: 'gemini-file:u1', sessionId: 's1', role: 'user', parts: [textPart('Make the message box flat and keep the time on the row.')], ts: now - CAPTURE_FIXTURE.minuteMs }),
    makeMessage({
      id: 'a2', sessionId: 's1', role: 'assistant',
      parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }, textPart(repeated)] as never,
      ts: now - 30_000,
    }),
    makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('And the sidebar?')], ts: now - 10_000 }),
  ];
  const rateOnly = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Keep going on the message box.')], ts: now - CAPTURE_FIXTURE.minuteMs })];
  const messages = home || fresh ? [] : scene === 'recovered' ? recovered : scene === 'rate-limit' ? rateOnly : [user, assistant];
  const approval = scene in RISK ? scene as keyof typeof RISK : null;
  const permission: Permission | null = scene === 'question'
    ? questionPermission(now)
    : scene === 'mcp'
      ? mcpPermission(now)
      : approval
        ? makePermission({
          id: 'perm1', sessionId: 's1', tool: 'Bash',
          input: { command: scene === 'hold-long' ? LONG_COMMAND : scene === 'approval-serious' || scene === 'hold-short' ? 'rm -rf ./build' : 'pnpm test' },
          ts: now - CAPTURE_FIXTURE.fortyFiveSecMs,
          risk: RISK[approval],
        })
        : null;
  const resetsAt = now + 3 * CAPTURE_FIXTURE.dayMs;
  const limited = {
    accountId: 'personal', current: 'seven_day', updatedAt: now,
    windows: [{ id: 'seven_day', percent: 100, status: 'rejected' as const, resetsAt, statusAt: now }],
  };
  const usageGlance = {
    accountId: 'personal', current: 'five_hour', updatedAt: now - CAPTURE_FIXTURE.minuteMs,
    windows: [
      { id: 'five_hour', percent: 42, resetsAt: now + CAPTURE_FIXTURE.hourMs },
      { id: 'seven_day', percent: 88, resetsAt: now + CAPTURE_FIXTURE.hourMs * 4 },
    ],
  };
  if (scene === 'quiet') noteSignals([{ type: 'status', sessionId: 's1' } as never], now - CAPTURE_FIXTURE.hourMs);
  usePrefs.getState().update({
    detailLevel: scene === 'work' ? 'everything' : 'summary',
    bypassNoticeDismissed: scene !== 'bypass',
    firstRunSeen: scene !== 'no-cli',
    permissionsIntroSeen: true,
    permissionsSeenGranted: scene === 'permissions-drift' ? { fullDisk: true, accessibility: true } : {},
    permissionsDriftHidden: {},
    ...(scene === 'age' ? { tuning: { tooltipDelayMs: 0 } } : {}),
  });
  useAccountMeta.setState({
    loaded: true,
    usage: scene === 'rate-limit' ? { personal: limited } : scene === 'usage' ? { personal: usageGlance } : {},
  });
  const host = createFakeHost({
    'project.list': () => (home ? [] : [project]),
    'profile.list': () => profiles,
    'account.models': () => (recoveredScene
      ? { models: [{ value: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', isDefault: true }], source: 'cli' as const }
      : { models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'account.usage': () => (scene === 'rate-limit' ? [limited] : scene === 'usage' ? [usageGlance] : []),
    'session.results': () => [],
    'window.list': () => [(home ? {
      id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
      projectIds: [], activeProjectId: null,
      layout: { sidebarOpen: true, rightPanel: 'closed', windowRole: 'main' },
    } : {
      id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
      projectIds: ['p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: true, activeSessionByProject: { p1: 's1' }, rightPanel: 'closed', windowRole: 'detached' },
    }) as never],
    'session.list': () => (home ? [] : [session]),
    'session.messages': () => ({ messages, pendingPermissions: permission ? [permission] : [] }),
    'session.changes': () => ({ source: 'git' as const, files: [], base: { label: '', at: null, sha: null }, chatFiles: [], truncated: false }),
    'labs.get': () => ({
      features: [{
        id: 'test.fixture', name: 'Sample lab', what: 'A switch used only in the screen lab.', writes: 'Nothing.', since: '0.1.56', ships: 'off' as const,
        limited: { kind: 'projects' as const }, state: 'off' as const, projects: [], cap: null,
      }],
    }),
    'attention.list': () => (permission ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: permission.ts }] as never : []),
    ...(scene === 'no-cli' ? {
      'claude.check': () => ({ found: false, signedIn: null, tried: [] }),
      'gemini.check': () => ({ found: false, auth: 'none' as const, agyFound: false, tried: [] }),
      'grok.check': () => ({ found: false, auth: 'none' as const, tried: [] }),
      'cursor.check': () => ({ found: false, tried: [] }),
      'kimi.check': () => ({ found: false, tried: [] }),
      'opencode.check': () => ({ found: false, tried: [] }),
      'dsh.check': () => ({ found: false, keyFound: false, enabled: false, tried: [] }),
    } : {}),
  });
  const store = createIdxStore('w1', {
    connection: 'open',
    projects: home ? {} : { p1: project },
    profiles,
    windowProjectIds: home ? [] : ['p1'],
    activeProjectId: home ? null : 'p1',
    sessions: home ? {} : { s1: session },
    activeSessionByProject: home ? {} : { p1: 's1' },
    messages: home ? {} : { s1: messages },
    messagesLoad: home ? {} : { s1: { status: 'ready', error: null } },
    permissions: permission ? { s1: [permission] } : {},
    attention: permission ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: permission.ts }] as never : [],
    sidebarOpen: true,
    windowRole: home || scene === 'quiet' ? 'main' : 'detached',
    view: viewFor(scene),
    settingsSection: sectionFor(scene),
    rightPanel: scene === 'turn-empty' ? { open: true, tab: 'diff' as const } : { open: false, tab: 'files' as const },
    draft: scene === 'bypass'
      ? { model: null, mode: 'bypass', profileId: 'personal' }
      : recoveredScene
        ? { model: 'gemini-2.5-pro', mode: 'ask', profileId: 'gem' }
        : { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

/** The capture harness seed, one scene at a time, on the real App. */
export function LabScreen({ scene }: { scene: LabScene }): ReactNode {
  const [boot] = useState(() => build(scene));
  useEffect(() => {
    // Hydration opens a main window on the Inbox and rewrites the draft. A detached window stays on the chat; the scene is put back once boot is ready.
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      const home = HOME.has(scene);
      boot.store.setState({
        view: viewFor(scene),
        settingsSection: sectionFor(scene),
        rightPanel: scene === 'turn-empty' ? { open: true, tab: 'diff' as const } : boot.store.getState().rightPanel,
        ...(home ? { activeProjectId: null, windowProjectIds: [], windowRole: 'main' as const } : { activeProjectId: 'p1' }),
        ...(scene === 'bypass' ? { draft: { ...boot.store.getState().draft, model: null, mode: 'bypass' as const, profileId: 'personal' } } : {}),
        ...(scene === 'recovered' ? { draft: { model: 'gemini-2.5-pro', mode: 'ask' as const, profileId: 'gem' } } : {}),
        ...(scene === 'reconnecting' ? { connection: 'closed' as const } : {}),
      });
      if (scene === 'rate-limit') {
        const now = Date.now();
        useAccountMeta.setState({
          loaded: true,
          usage: {
            personal: {
              accountId: 'personal', current: 'seven_day', updatedAt: now,
              windows: [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: now + 3 * CAPTURE_FIXTURE.dayMs, statusAt: now }],
            },
          },
        });
      }
    };
    put();
    return boot.store.subscribe(put);
  }, [boot, scene]);
  useEffect(() => {
    if (scene !== 'model' && scene !== 'usage') return undefined;
    const sel = scene === 'model' ? '[data-picker="model"]' : '[data-testid="plan-usage"]';
    const id = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return;
      el.click();
      window.clearInterval(id);
    }, 200);
    return () => window.clearInterval(id);
  }, [scene]);
  useEffect(() => {
    const marker = MARKER[scene];
    const id = window.setInterval(() => {
      const sceneEl = document.querySelector('[data-lab-scene]');
      // The boot frame's label starts with "Starting ". Update copy also says "Starting download…", so a body-text search would never mark that scene ready.
      if (!sceneEl || document.querySelector('[data-boot-skeleton], [aria-label^="Starting "]')) return;
      if (marker && !document.querySelector(marker)) return;
      sceneEl.setAttribute('data-lab-ready', '1');
      window.clearInterval(id);
    }, 200);
    return () => window.clearInterval(id);
  }, [scene]);
  useEffect(() => {
    if (scene === 'snooze') useSnoozePicker.getState().open('s1');
    if (scene !== 'labs' && scene !== 'remove' && scene !== 'chat-options' && scene !== 'age' && scene !== 'hold-long' && scene !== 'hold-short') return undefined;
    const id = window.setInterval(() => {
      if (scene === 'labs') {
        const more = document.querySelector<HTMLElement>('[data-lab] button[aria-label="More"]');
        if (!more) return;
        more.click();
        window.clearInterval(id);
      } else if (scene === 'remove') {
        const menu = document.querySelector<HTMLElement>('[data-row-menu]');
        if (!menu) return;
        menu.click();
        window.setTimeout(() => {
          const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => (el.textContent ?? '').includes('Remove'));
          item?.click();
        }, 200);
        window.clearInterval(id);
      } else if (scene === 'chat-options') {
        const chip = document.querySelector<HTMLElement>('[data-testid="chat-settings-chip"]');
        if (!chip) return;
        chip.click();
        window.setTimeout(() => document.querySelector<HTMLElement>('[data-testid="chat-setting-mode"] button')?.click(), 200);
        window.clearInterval(id);
      } else if (scene === 'hold-long' || scene === 'hold-short') {
        const review = document.querySelector<HTMLElement>('[data-testid="approval-review"]');
        if (!review) return;
        review.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        window.clearInterval(id);
      } else {
        const age = document.querySelector<HTMLElement>('[data-row-age] time');
        if (!age) return;
        window.setTimeout(() => age.parentElement?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true })), 250);
        window.clearInterval(id);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [scene]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={scene}>
      {scene === 'age' ? <style>{'[data-lab-scene="age"] [data-chat-row] span.hidden{display:grid !important}[data-lab-scene="age"] [data-row-age]{opacity:1 !important;margin-right:3.5rem}'}</style> : null}
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
