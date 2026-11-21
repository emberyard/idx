/**
 * Dev-only full-window capture. Mounts the real App against an in-memory host.
 * Not shipped: the product index never loads this module.
 */
import { CAPTURE_FIXTURE, PRODUCT_NAME } from '#config';
import { createRoot } from 'react-dom/client';
import { App } from '../app/App';
import { setPreloadForTests, type IdxPreload } from '../host/preload';
import { createIdxStore } from '../store/store';
import { createFakeHost, fakeSafety } from '../test/fakeHost';
import { makeAttention, makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart, T0 } from '../test/fixtures';
import { initTheme } from '../theme/theme';
import '../styles.css';

const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
const scene = q.get('scene') ?? 'chat';
localStorage.setItem('idx.theme', theme);

function stub(): IdxPreload {
  const fn = (() => stub()) as unknown as IdxPreload;
  return new Proxy(fn, {
    get(_t, p) {
      if (p === 'then') return undefined;
      if (p === 'windowId') return 'w1';
      if (p === 'windowKind') return 'project';
      if (p === 'hostReady') return true;
      if (p === 'productName') return PRODUCT_NAME;
      if (p === 'appVersion') return '0';
      if (p === 'hostPort') return 0;
      if (p === 'hostToken') return null;
      if (p === 'devMarker') return false;
      if (p === 'recovery') return { current: null, onChange: () => () => {} };
      return stub();
    },
    apply() {
      const value = stub();
      const promise = Promise.resolve(value);
      return new Proxy(value, {
        get(target, prop, receiver) {
          if (prop === 'then') return promise.then.bind(promise);
          return Reflect.get(target, prop, receiver);
        },
      });
    },
  });
}

const project = makeProject({ id: 'p1', name: 'idx', path: '/tmp/idx-1000/idx', kind: 'repo' });
const NOW = Date.now() - CAPTURE_FIXTURE.ageMs;
const idle = makeSession({ id: 's1', projectId: 'p1', title: 'Quiet the file list', status: 'idle', preview: 'Debounce the tree and patch the root.', createdAt: NOW, updatedAt: NOW, lastEventAt: NOW });

const contextPart = { type: 'context' as const, usedTokens: CAPTURE_FIXTURE.usedTokens, maxTokens: CAPTURE_FIXTURE.maxTokens, percentage: 9 };

function messagesFor(kind: string) {
  const user = (id: string, text: string, extra: Record<string, unknown> = {}) =>
    makeMessage({ id, sessionId: 's1', role: 'user', parts: [textPart(text)], ts: NOW + Number(id.slice(1)) * CAPTURE_FIXTURE.stepMs, ...extra });
  const bot = (id: string, text: string, parts = [textPart(text)]) =>
    makeMessage({ id, sessionId: 's1', role: 'assistant', parts, ts: NOW + Number(id.slice(1)) * CAPTURE_FIXTURE.stepMs });
  if (kind === 'chat') {
    return [
      user('m1', 'The file tree re-lists the whole root on every save. Can we only patch what changed?'),
      bot('m2', 'Yes. A trailing debounce and a root-only patch keep the open folder still while a file is saved.', [
        textPart('Yes. A trailing debounce and a root-only patch keep the open folder still while a file is saved.'),
        contextPart,
      ]),
    ];
  }
  if (kind === 'long' || kind === 'approval' || kind === 'error' || kind === 'queued' || kind === 'bypass') {
    return [
      user('m1', 'Walk the renderer and list what still feels average.'),
      bot('m2', 'Three things stand out: the dialog sheet, the empty home, and how a waiting approval sits in the thread.', [
        textPart('Three things stand out: the dialog sheet, the empty home, and how a waiting approval sits in the thread.'),
        { type: 'tool_use', id: 'tu1', name: 'Read', input: { path: 'apps/renderer/src/ui/Dialog.tsx' } },
      ]),
      makeMessage({
        id: 'm3', sessionId: 's1', role: 'user', ts: NOW + CAPTURE_FIXTURE.toolResultMs,
        parts: [{ type: 'tool_result', id: 'tu1', output: 'export function Dialog… stacked backdrops, one Escape.', isError: false }],
      }),
      bot('m4', 'The back dialog is hidden, but the sheet itself is still a plain glass card with a small title.'),
      user('m5', 'Also check the composer when a turn is queued and when Run without asking is on.'),
      bot('m6', 'Queued text should read as waiting, not as a second conversation. Run without asking should be one quiet line, not a second banner.', [
        textPart('Queued text should read as waiting, not as a second conversation. Run without asking should be one quiet line, not a second banner.'),
        contextPart,
      ]),
    ];
  }
  return [];
}

const status = scene === 'approval' ? 'needs_you' : scene === 'error' ? 'error' : scene === 'queued' ? 'working' : 'idle';
const session = makeSession({
  ...idle,
  status,
  ...(scene === 'error' ? { lastError: 'The agent stopped: the host closed the turn before a reply.' } : {}),
});
const queuedMsg = scene === 'queued'
  ? [makeMessage({ id: 'm7', sessionId: 's1', role: 'user', queued: true, parts: [textPart('And open the files panel on the right when you are done.')], ts: NOW + CAPTURE_FIXTURE.queuedMs })]
  : [];
const perms = scene === 'approval' ? [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test -- apps/renderer' }, ts: NOW })] : [];

const empty = scene === 'empty';
const host = createFakeHost({
  ...fakeSafety(scene === 'bypass' ? { alwaysBypass: true, alwaysBypassIntroduced: true, bypassConfirmed: { p1: true } } : {}),
  'project.list': () => (empty ? [] : [project]),
  'session.list': () => (empty ? [] : [session]),
  'profile.list': () => [makeProfile()],
  'window.list': () => [{
    id: 'w1',
    kind: 'project' as const,
    bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.windowWidth, height: CAPTURE_FIXTURE.windowHeight },
    projectIds: empty ? [] : ['p1'],
    activeProjectId: empty ? null : 'p1',
    layout: {
      sidebarOpen: true,
      rightPanel: null,
      activeSessionByProject: empty ? {} : { p1: 's1' },
    },
  }] as never,
  'session.messages': () => ({ messages: [...messagesFor(scene), ...queuedMsg], pendingPermissions: perms }),
  'attention.list': () => (scene === 'approval' ? [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', since: NOW })] : scene === 'error' ? [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'error', since: NOW })] : []),
});

setPreloadForTests(stub());
const store = createIdxStore('w1', { windowKind: 'project' });
initTheme();

if (scene === 'about') {
  const showAbout = () => {
    if (store.getState().view !== 'settings' || store.getState().settingsSection !== 'about') {
      store.setState({ view: 'settings', settingsSection: 'about' });
    }
  };
  showAbout();
  store.subscribe(showAbout);
}
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<App client={host} store={store} />);

const mark = () => {
  const boot = store.getState().boot;
  const wait = document.getElementById('capture-wait');
  if (wait && boot.status === 'ready') wait.remove();
  else if (wait) wait.textContent = `boot ${boot.status}${boot.status === 'error' ? ' ' + boot.error : ''}`;
  if (boot.status === 'ready') document.documentElement.dataset.capture = 'ready';
};
store.subscribe(mark);
mark();
