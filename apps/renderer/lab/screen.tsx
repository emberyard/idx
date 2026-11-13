import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { useAccountMeta } from '../src/accounts/meta';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient, Permission } from '../src/host/rpc';
import type { IdxStore } from '../src/store/store';
import { createIdxStore } from '../src/store/store';
import { noteSignals } from '../src/store/liveSignal';
import { useSnoozePicker } from '../src/store/useSnooze';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';
import { foldMemory } from '../src/store/foldMemory';
import { buildThread, isThreadScene, threadAfterBoot, threadFocus, type ThreadScene } from './thread';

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
  | ThreadScene;

const RISK = {
  'approval-safe': { level: 'safe' as const, reason: 'Reads a file' },
  'approval-caution': { level: 'caution' as const, reason: 'Installs packages' },
  'approval-serious': { level: 'serious' as const, reason: 'Deletes the build folder' },
  'hold-long': { level: 'serious' as const, reason: 'Deletes the build folder' },
  'hold-short': { level: 'serious' as const, reason: 'Deletes the build folder' },
};

const LONG_COMMAND = 'rm -rf ./build ./dist ./coverage .turbo node_modules/.cache && echo cleaned';

const SETTINGS = new Set<LabScene>(['settings', 'appearance', 'labs']);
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

let preloadReady = false;
let imagesPatched = false;

/** Storybook cannot load idx-file pictures. Point every lab image at the sample sketch. */
function patchLabImages(): void {
  if (imagesPatched || typeof HTMLImageElement === 'undefined') return;
  imagesPatched = true;
  const proto = HTMLImageElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'src');
  const setAttr = proto.setAttribute;
  if (!desc?.set || !desc.get) return;
  const apply = (value: string) => (value.startsWith('idx-file:') ? '/lab-sample.svg' : value);
  Object.defineProperty(proto, 'src', {
    configurable: true,
    enumerable: desc.enumerable ?? true,
    get: desc.get,
    set(this: HTMLImageElement, value: string) { desc.set!.call(this, apply(String(value))); },
  });
  proto.setAttribute = function (this: HTMLImageElement, name: string, value: string) {
    setAttr.call(this, name, name === 'src' ? apply(String(value)) : value);
  };
}

function build(scene: LabScene): { host: HostClient; store: IdxStore } {
  if (!preloadReady) {
    installCapturePreload();
    preloadReady = true;
  }
  patchLabImages();
  if (isThreadScene(scene)) return buildThread(scene);
  foldMemory.setLevel('s1', null);
  const now = Date.now();
  const project = makeProject({ id: 'p1', name: 'Repo', path: '/private/tmp/idx-lab/repo', kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const agy = scene === 'chat-options';
  const profile = agy
    ? makeProfile({ id: 'personal', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-google' })
    : makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const fresh = scene === 'new-chat';
  const running = scene === 'turn-empty' || scene === 'quiet';
  const session = makeSession({
    id: 's1', projectId: 'p1', profileId: 'personal', title: 'Composer',
    kind: agy ? 'gemini' : 'claude',
    permissionMode: scene === 'bypass' ? 'bypass' : 'accept-edits',
    status: running ? 'working' : 'idle',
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
  const messages = fresh ? [] : [user, assistant];
  const approval = scene in RISK ? scene as keyof typeof RISK : null;
  const permission: Permission | null = scene === 'question' ? questionPermission(now) : scene === 'mcp' ? mcpPermission(now) : approval
    ? makePermission({
      id: 'perm1', sessionId: 's1', tool: 'Bash',
      input: { command: scene === 'hold-long' ? LONG_COMMAND : scene === 'approval-serious' || scene === 'hold-short' ? 'rm -rf ./build' : 'pnpm test' },
      ts: now - CAPTURE_FIXTURE.fortyFiveSecMs,
      risk: RISK[approval],
    })
    : null;
  if (scene === 'quiet') noteSignals([{ type: 'status', sessionId: 's1' } as never], now - CAPTURE_FIXTURE.hourMs);
  usePrefs.setState({
    detailLevel: scene === 'work' ? 'everything' : 'summary',
    chatWidth: 'auto',
    chatWidthByProject: {},
    chatWidthByWindow: {},
    defaultProfileId: null,
    bypassNoticeDismissed: scene !== 'bypass',
    ...(scene === 'age' ? { tuning: { tooltipDelayMs: 0 } } : {}),
  });
  if (scene === 'usage') {
    useAccountMeta.setState({
      loaded: true,
      usage: {
        personal: {
          accountId: 'personal', current: 'five_hour', updatedAt: now - CAPTURE_FIXTURE.minuteMs,
          windows: [
            { id: 'five_hour', percent: 42, resetsAt: now + CAPTURE_FIXTURE.hourMs },
            { id: 'seven_day', percent: 88, resetsAt: now + CAPTURE_FIXTURE.hourMs * 4 },
          ],
        },
      },
    });
  }
  const host = createFakeHost({
    'project.list': () => [project],
    'profile.list': () => [profile],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{
      id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
      projectIds: ['p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: true, activeSessionByProject: { p1: 's1' }, rightPanel: 'closed', windowRole: 'detached' },
    } as never],
    'session.list': () => [session],
    'session.messages': () => ({ messages, pendingPermissions: permission ? [permission] : [] }),
    'session.changes': () => ({ source: 'git' as const, files: [], base: { label: '', at: null, sha: null }, chatFiles: [], truncated: false }),
    'labs.get': () => ({
      features: [{
        id: 'test.fixture', name: 'Sample lab', what: 'A switch used only in the screen lab.', writes: 'Nothing.', since: '0.1.56', ships: 'off' as const,
        limited: { kind: 'projects' as const }, state: 'off' as const, projects: [], cap: null,
      }],
    }),
    'attention.list': () => (permission ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: permission.ts }] as never : []),
  });
  const store = createIdxStore('w1', {
    connection: 'open',
    projects: { p1: project },
    profiles: [profile],
    windowProjectIds: ['p1'],
    activeProjectId: 'p1',
    sessions: { s1: session },
    activeSessionByProject: { p1: 's1' },
    messages: { s1: messages },
    messagesLoad: { s1: { status: 'ready', error: null } },
    permissions: permission ? { s1: [permission] } : {},
    attention: permission ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: permission.ts }] as never : [],
    sidebarOpen: true,
    view: SETTINGS.has(scene) ? 'settings' : scene === 'remove' ? 'projects' : scene === 'quiet' ? 'home' : 'chat',
    settingsSection: scene === 'appearance' ? 'appearance' : scene === 'labs' ? 'labs' : 'general',
    rightPanel: scene === 'turn-empty' ? { open: true, tab: 'diff' as const } : { open: false, tab: 'files' as const },
    draft: scene === 'bypass'
      ? { model: null, mode: 'bypass', profileId: 'personal' }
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
      if (isThreadScene(scene)) { threadAfterBoot(scene, boot.store); return; }
      boot.store.setState({
        view: SETTINGS.has(scene) ? 'settings' : scene === 'remove' ? 'projects' : scene === 'quiet' ? 'home' : 'chat',
        settingsSection: scene === 'appearance' ? 'appearance' : scene === 'labs' ? 'labs' : 'general',
        activeProjectId: 'p1',
        rightPanel: scene === 'turn-empty' ? { open: true, tab: 'diff' as const } : boot.store.getState().rightPanel,
        ...(scene === 'bypass' ? { draft: { ...boot.store.getState().draft, model: null, mode: 'bypass' as const, profileId: 'personal' } } : {}),
      });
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
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={scene} {...(isThreadScene(scene) && threadFocus(scene) ? { 'data-lab-focus': threadFocus(scene) } : {})}>
      {scene === 'age' ? <style>{'[data-lab-scene="age"] [data-chat-row] span.hidden{display:grid !important}[data-lab-scene="age"] [data-row-age]{opacity:1 !important;margin-right:3.5rem}'}</style> : null}
      {scene === 'cli-marks' ? <style>{'[data-lab-scene="cli-marks"] [data-chat-row] span.hidden:has([data-row-trail]){display:grid !important}'}</style> : null}
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
