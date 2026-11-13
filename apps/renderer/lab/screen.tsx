import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { useAccountMeta } from '../src/accounts/meta';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient, Permission } from '../src/host/rpc';
import type { IdxStore } from '../src/store/store';
import { createIdxStore } from '../src/store/store';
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
  | 'bypass';

const RISK = {
  'approval-safe': { level: 'safe' as const, reason: 'Reads a file' },
  'approval-caution': { level: 'caution' as const, reason: 'Installs packages' },
  'approval-serious': { level: 'serious' as const, reason: 'Deletes the build folder' },
};

let preloadReady = false;

function build(scene: LabScene): { host: HostClient; store: IdxStore } {
  if (!preloadReady) {
    installCapturePreload();
    preloadReady = true;
  }
  const now = Date.now();
  const project = makeProject({ id: 'p1', name: 'Repo', path: '/tmp/idx-lab/repo', kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const profile = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const fresh = scene === 'new-chat';
  const session = makeSession({
    id: 's1', projectId: 'p1', profileId: 'personal', title: 'Composer',
    permissionMode: scene === 'bypass' ? 'bypass' : 'accept-edits',
    status: 'idle', createdAt: now - CAPTURE_FIXTURE.hourMs, updatedAt: now - CAPTURE_FIXTURE.minuteMs, lastEventAt: now - CAPTURE_FIXTURE.minuteMs,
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
  const approval = scene.startsWith('approval-') ? scene as keyof typeof RISK : null;
  const permission: Permission | null = approval
    ? makePermission({
      id: 'perm1', sessionId: 's1', tool: 'Bash',
      input: { command: approval === 'approval-serious' ? 'rm -rf ./build' : 'pnpm test' },
      ts: now - CAPTURE_FIXTURE.fortyFiveSecMs,
      risk: RISK[approval],
    })
    : null;
  usePrefs.setState({ detailLevel: scene === 'work' ? 'everything' : 'summary', bypassNoticeDismissed: scene !== 'bypass' });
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
    view: scene === 'settings' || scene === 'appearance' ? 'settings' : 'chat',
    settingsSection: scene === 'appearance' ? 'appearance' : 'general',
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
      boot.store.setState({
        view: scene === 'settings' || scene === 'appearance' ? 'settings' : 'chat',
        settingsSection: scene === 'appearance' ? 'appearance' : 'general',
        activeProjectId: 'p1',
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
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={scene}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
