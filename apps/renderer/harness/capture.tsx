import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/app/App';
import { initTheme } from '../src/theme/theme';
import { CAPTURE_FIXTURE, RENDERER } from '#config';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { installCapturePreload } from './preloadStub';
import '../src/styles.css';
import { SCENE_PROFILES, sceneModels, sceneUsage } from './accountsScene';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'chat';
/** ticket 1402: the owner's accounts (three Claude accounts and every other agent); `accounts-new` is a New chat draft. */
const acct = scene === 'accounts' || scene === 'accounts-new';
const draftOnly = scene === 'accounts-new';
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
const profile = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
const profiles = acct ? SCENE_PROFILES : [
  profile,
  makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' }),
  makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }),
  makeProfile({ id: 'kimi', label: 'Kimi', provider: 'kimi', kind: 'kimi-default' }),
  makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode', kind: 'opencode-default' }),
  makeProfile({ id: 'dsh', label: 'DeepSeek', provider: 'dsh', kind: 'dsh-default' }),
];
const session = makeSession({
  id: 's1', projectId: 'p1', profileId: acct ? 'claude-dubmate' : 'personal', title: acct ? 'Project overview questions' : 'Composer',
  ...(acct ? { model: q.get('model') ?? 'claude-opus-5-5', chatOptions: { effort: 'medium' } } : {}),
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
    ...(acct ? [{ type: 'usage', model: 'claude-opus-5-5', profileId: 'claude-dubmate', inputTokens: 1200, outputTokens: 300, durationMs: 4000, costUsd: null, totalCostUsd: null, totalTokens: 1500 }] : []),
  ] as never,
  ts: now - CAPTURE_FIXTURE.minuteMs,
});
const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('Also drop the glass on menus.')], ts: now - CAPTURE_FIXTURE.tenSecMs, queued: true });
const messages = scene === 'empty'
  ? []
  : scene === 'queued'
    ? [user, assistant, queued]
    : scene === 'long' || scene === 'error' || scene === 'approval' || scene === 'question' || scene === 'bypass'
      ? [user, assistant, makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('Show the approval on the same column.')], ts: now - CAPTURE_FIXTURE.fortySecMs }), makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Waiting on you before I run the suite again.')], ts: now - CAPTURE_FIXTURE.twentySecMs })]
      : [user, assistant];

/** ticket 1738: the owner's question card (a long question, three described options and Other) to check the card's box at any width. */
const questionAsk = makePermission({
  id: 'permq', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs,
  input: { questions: [{
    question: 'The phone build is ready and the learning step is still half done. Ship the phone build now with the learning step hidden, ship it without learning at all, or hold the release until learning is finished and tested end to end on a real phone?',
    header: 'Ship', multiSelect: false,
    options: [
      { label: 'Ship now (Recommended)', description: 'Release today with the learning step hidden behind its switch; turn it on once it is tested.' },
      { label: 'Phone first, no learning', description: 'Release the phone build alone and take the learning step out of this release entirely.' },
      { label: 'Hold', description: 'Wait until learning is finished and tested on a real phone, then release both together.' },
    ],
  }] },
});
const pending = scene === 'approval'
  ? [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' }, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs })]
  : scene === 'question' ? [questionAsk] : [];

/** ticket 1744: several projects (ages, none, working, expanded, one without chats) to check the sidebar's right-hand slots. */
const sidebarScene = scene === 'sidebar';
const extraProjects = sidebarScene ? ['Alpha', 'Beta service', 'Gamma', 'Delta lab', 'Epsilon'].map((name, i) => makeProject({ id: `x${i}`, name, path: `/tmp/idx-capture/${name}`, kind: 'repo', createdAt: now - 86_400_000, lastOpenedAt: now - 60_000 - i })) : [];
const ageMs = [86_400_000, 3 * 3_600_000, 9 * 86_400_000, 0, 45 * 60_000];
const extraSessions = extraProjects.flatMap((p, i) => i === 3 ? [] : [makeSession({ id: `xs${i}`, projectId: p.id, profileId: 'personal', title: `Chat in ${p.name}`, status: i === 1 ? 'working' : 'idle', pinned: i === 0, createdAt: now - ageMs[i]!, updatedAt: now - ageMs[i]!, lastEventAt: now - ageMs[i]! })]);
const allProjects = [project, ...extraProjects];
const allSessions = [session, ...extraSessions, ...(sidebarScene ? [makeSession({ id: 'xp', projectId: 'p1', profileId: 'personal', title: 'Pinned chat that is quite long indeed', pinned: true, status: 'idle', createdAt: now - 5 * 86_400_000, updatedAt: now - 5 * 86_400_000, lastEventAt: now - 5 * 86_400_000 })] : [])];

const host = createFakeHost({
  'project.list': () => allProjects,
  'profile.list': () => profiles,
  'account.models': (p: { id: string }) => (acct ? { models: sceneModels(p.id), source: 'cli' as const } : {
    models: p.id === 'grok'
      ? [{ value: 'grok-build', displayName: 'Grok Build', isDefault: true }]
      : [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }],
    source: 'cli' as const,
  }),
  ...(acct ? { 'session.models': () => sceneModels('claude-dubmate'), 'account.usage': () => sceneUsage(now) } : {}),
  'window.list': () => [{
    id: 'w1', kind: sidebarScene && q.get('win') !== 'project' ? 'main' : 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
    projectIds: allProjects.map((x) => x.id), activeProjectId: 'p1',
    layout: { sidebarOpen: true, activeSessionByProject: scene === 'empty' || draftOnly ? {} : { p1: 's1' }, rightPanel: acct && !draftOnly ? 'details' : 'closed' },
  } as never],
  'session.list': () => scene === 'empty' ? [] : allSessions,
  'session.messages': () => ({ messages, pendingPermissions: pending }),
  'attention.list': () => pending.length > 0 ? [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: now - CAPTURE_FIXTURE.fortyFiveSecMs }] as never : [],
});

const store = createIdxStore('w1', {
  connection: 'open',
  projects: Object.fromEntries(allProjects.map((x) => [x.id, x])),
  profiles,
  windowProjectIds: allProjects.map((x) => x.id),
  activeProjectId: 'p1',
  sessions: scene === 'empty' ? {} : Object.fromEntries(allSessions.map((x) => [x.id, x])),
  activeSessionByProject: scene === 'empty' || draftOnly ? {} : { p1: 's1' },
  messages: scene === 'empty' ? {} : { s1: messages },
  messagesLoad: scene === 'empty' ? {} : { s1: { status: 'ready', error: null } },
  permissions: pending.length > 0 ? { s1: pending } : {},
  sidebarOpen: true,
  view: 'chat',
  draft: scene === 'bypass' ? { model: null, mode: 'bypass', profileId: 'personal' } : { model: null, mode: 'ask', profileId: acct ? 'claude-main' : profiles.some((p) => p.id === q.get('cli')) ? q.get('cli')! : 'personal' },
  outgoing: scene === 'queued' ? { s1: [{ id: 'out1', text: 'Also drop the glass on menus.', attachments: [], mode: 'send', at: Date.now(), state: 'sending', cli: 'Claude', starting: false }] } : {},
});

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><App client={host} store={store} /></StrictMode>);
const open = q.get('open');
const cliName = q.get('cli');
if (cliName) {
  window.setTimeout(() => {
    document.querySelector<HTMLElement>('[data-picker="profile"]')?.click();
    window.setTimeout(() => {
      const row = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((el) => (el.textContent ?? '').toLowerCase().startsWith(cliName));
      row?.click();
      if (open === 'model') window.setTimeout(() => document.querySelector<HTMLElement>('[data-picker="model"]')?.click(), 500);
    }, 250);
  }, 400);
} else if (open === 'cli' || open === 'model') {
  window.setTimeout(() => document.querySelector<HTMLElement>(`[data-picker="${open === 'cli' ? 'profile' : 'model'}"]`)?.click(), 400);
}
document.documentElement.dataset.capture = 'ready';
