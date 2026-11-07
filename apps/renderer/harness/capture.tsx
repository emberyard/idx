import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../app/App';
import { initTheme } from '../theme/theme';
import { CAPTURE_FIXTURE, RENDERER } from '#config';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { installCapturePreload } from './preloadStub';
import '../styles.css';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'chat';
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
localStorage.setItem(RENDERER.storage.theme, theme);
document.documentElement.dataset.theme = theme;

window.addEventListener('error', (e) => {
  // A benign loop warning from the layout observer is not a broken page.
  if (e.message.includes('ResizeObserver')) return;
  const p = document.createElement('pre');
  p.textContent = `capture error: ${e.message}`;
  p.style.cssText = 'color:var(--idx-error-foreground);background:var(--idx-error);padding:0.75rem;white-space:pre-wrap';
  document.body.prepend(p);
});
installCapturePreload();
initTheme();

const now = Date.now();
const project = makeProject({ id: 'p1', name: 'Repo', path: '/tmp/idx-capture/repo', kind: 'repo', createdAt: now - 86_400_000, lastOpenedAt: now - 60_000 });
const profile = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' });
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
    { type: 'tool_result', id: 't1', output: scene === 'error' ? 'ELIFECYCLE Test failed' : 'Tests passed', isError: scene === 'error' },
    textPart(scene === 'error' ? 'The test run failed. The row stays red.' : 'The time stays on the row. The box is an opaque field.'),
  ] as never,
  ts: now - CAPTURE_FIXTURE.minuteMs,
});
const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('Also drop the glass on menus.')], ts: now - CAPTURE_FIXTURE.tenSecMs, queued: true });
const messages = scene === 'empty'
  ? []
  : scene === 'queued'
    ? [user, assistant, queued]
    : scene === 'long' || scene === 'error' || scene === 'approval' || scene === 'bypass'
      ? [user, assistant, makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('Show the approval on the same column.')], ts: now - CAPTURE_FIXTURE.fortySecMs }), makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Waiting on you before I run the suite again.')], ts: now - CAPTURE_FIXTURE.twentySecMs })]
      : [user, assistant];

const host = createFakeHost({
  'project.list': () => [project],
  'profile.list': () => [profile],
  'window.list': () => [{
    id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
    projectIds: ['p1'], activeProjectId: 'p1',
    layout: { sidebarOpen: true, activeSessionByProject: scene === 'empty' ? {} : { p1: 's1' }, rightPanel: 'closed' },
  } as never],
  'session.list': () => scene === 'empty' ? [] : [session],
  'session.messages': () => ({ messages, pendingPermissions: scene === 'approval' ? [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' }, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs })] : [] }),
  'attention.list': () => scene === 'approval' ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: now - CAPTURE_FIXTURE.fortyFiveSecMs }] as never : [],
});

const store = createIdxStore('w1', {
  connection: 'open',
  projects: { p1: project },
  profiles: [profile],
  windowProjectIds: ['p1'],
  activeProjectId: 'p1',
  sessions: scene === 'empty' ? {} : { s1: session },
  activeSessionByProject: scene === 'empty' ? {} : { p1: 's1' },
  messages: scene === 'empty' ? {} : { s1: messages },
  messagesLoad: scene === 'empty' ? {} : { s1: { status: 'ready', error: null } },
  permissions: scene === 'approval' ? { s1: [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' }, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs })] } : {},
  sidebarOpen: true,
  view: 'chat',
  draft: scene === 'bypass' ? { model: null, mode: 'bypass', profileId: 'personal' } : { model: null, mode: 'ask', profileId: 'personal' },
  outgoing: scene === 'queued' ? { s1: [{ id: 'out1', text: 'Also drop the glass on menus.', attachments: [], mode: 'send', at: Date.now(), state: 'sending', cli: 'Claude', starting: false }] } : {},
});

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><App client={host} store={store} /></StrictMode>);
document.documentElement.dataset.capture = 'ready';
