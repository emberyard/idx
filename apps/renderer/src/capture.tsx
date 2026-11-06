/**
 * Real renderer, fixture host. Open capture.html?theme=dark&scene=long
 * Scenes: empty, chat, long, approval, error, queued, bypass, stream, settled.
 * Used by scripts/capture/real-app.mjs. Not a product route.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RENDERER } from '#config';
import { App } from './app/App';
import { setPreloadForTests, type IdxPreload } from './host/preload';
import { createFakeHost } from './test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from './test/fixtures';
import { initTheme } from './theme/theme';
import './styles.css';

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'light' ? 'light' : 'dark';
const scene = params.get('scene') ?? 'long';

localStorage.setItem(RENDERER.storage.theme, theme);
document.documentElement.dataset.theme = theme;
initTheme();

const off = () => () => {};
/** Unknown preload fields. `on*` calls return an unsubscribe; other calls return a promise. */
function branch(name = ''): unknown {
  const fn = () => (name.startsWith('on') ? () => {} : Promise.resolve([]));
  return new Proxy(fn, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      return branch(String(prop));
    },
  });
}
const stub = {
  windowId: 'w1',
  windowKind: 'project',
  hostReady: true,
  hostPort: 1,
  hostToken: null,
  appVersion: '0',
  productName: 'IDX',
  obs: { onNotice: off, startupMs: async () => null, report: async () => {}, diagnostics: async () => ({ dataDir: '/tmp/idx-capture' }) },
  browser: { onTabs: off, setPrefs: () => {} },
  views: { onDocked: off, popOut: async () => ({ ok: false as const }), dock: async () => {}, dockThisWindow: async () => {}, focus: async () => false },
  onFocusSession: off,
  onWindowState: off,
  onNewChatIn: off,
  onUnlockPrompt: off,
  onMenuCommand: off,
  onHost: off,
  recovery: { current: null, onChange: off },
  pathForFile: async () => null,
  saveClipboardImage: async () => null,
  closeThisWindow: () => {},
  setReminder: async () => false,
  cancelReminder: async () => {},
  reportNeedsYou: () => {},
  listWindows: async () => [],
  refreshWindowLocks: undefined,
} as unknown as IdxPreload;
setPreloadForTests(new Proxy(stub, {
  get(target, prop, receiver) {
    if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
    return branch(String(prop));
  },
}) as IdxPreload);

const project = makeProject({ id: 'p1', name: 'Billing', path: '/tmp/idx-capture/billing', kind: 'folder', createdAt: Date.now(), lastOpenedAt: Date.now() });
const session = makeSession({
  id: 's1', projectId: 'p1', title: scene === 'error' ? 'Invoice export failed' : 'Trim the long chat',
  createdAt: Date.now(), updatedAt: Date.now(), lastEventAt: Date.now(),
  status: scene === 'error' ? 'error' : scene === 'approval' || scene === 'stream' ? 'working' : 'idle',
  lastError: scene === 'error' ? 'The export stopped after the totals sheet.' : null,
  permissionMode: scene === 'bypass' ? 'bypass' : 'ask',
});
const perm = makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' } });

function history(n: number) {
  const out = [];
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    out.push(makeMessage({ id: `u${i}`, sessionId: 's1', role: 'user', parts: [textPart(i === 0 ? 'Trim a long chat so the latest rows stay mounted.' : `Follow-up ${i}`)], ts: now - (n - i) * 60_000 }));
    const parts = i === n - 1
      ? [textPart('Only the latest rows are mounted. Older ones come back from Show earlier.'), { type: 'tool_use' as const, id: 't1', name: 'Bash', input: { command: 'git diff --stat' } }]
      : [textPart(`Settled answer ${i}. The row should stay still while a later reply streams.`)];
    out.push(makeMessage({ id: `a${i}`, sessionId: 's1', role: 'assistant', parts, ts: now - (n - i) * 60_000 + 30_000 }));
  }
  if (scene === 'queued') {
    out.push(makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('Send this after the current turn.')], ts: now + 1000, queued: true }));
  }
  return out;
}

const messages = scene === 'empty' ? [] : scene === 'chat' ? history(2) : history(18);
const projects = scene === 'empty' ? [] : [project];
const sessions = scene === 'empty' ? [] : [session];
const windowRow = {
  id: 'w1',
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  projectIds: projects.map((p) => p.id),
  activeProjectId: projects[0]?.id ?? null,
  layout: { activeSessionByProject: scene === 'empty' ? {} : { p1: 's1' }, sidebarOpen: true },
};

const client = createFakeHost({
  'project.list': async () => projects,
  'session.list': async () => sessions,
  'window.list': async () => [windowRow] as never,
  'profile.list': async () => [makeProfile()],
  'attention.list': async () => (scene === 'approval' ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 1 }] as never : []),
  'session.messages': async () => ({ messages, pendingPermissions: scene === 'approval' ? [perm] : [] }),
  'session.liveIds': async () => (scene === 'approval' || scene === 'stream' ? ['s1'] : []),
});
client.setStatus('open');

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><App client={client} /></StrictMode>);

if (scene === 'stream') {
  const words = ['The', ' composer', ' stays', ' put', ' while', ' this', ' sentence', ' grows.'];
  let i = 0;
  window.setInterval(() => {
    const text = words[i % words.length] ?? '.';
    i += 1;
    client.emit('session.event', { sessionId: 's1', type: 'delta', messageId: 'a17', kind: 'text', text });
  }, 180);
}
