import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../app/App';
import { initTheme } from '../theme/theme';
import { setPreloadForTests } from '../host/preload';
import { installPreloadMock } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createIdxStore } from '../store/store';
import '../styles.css';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'chat';
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
const nativeMatch = window.matchMedia.bind(window);
window.matchMedia = (query: string) => {
  if (!query.includes('prefers-color-scheme')) return nativeMatch(query);
  const matches = theme === 'dark' ? query.includes('dark') : query.includes('light');
  return { matches, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as MediaQueryList;
};
installPreloadMock();
setPreloadForTests(installPreloadMock());
initTheme();

const now = Date.now();
const recent = { createdAt: now - 86_000_000, updatedAt: now - 120_000, lastEventAt: now - 90_000, lastActivityAt: now - 90_000 };
const project = makeProject({ id: 'p1', name: 'billing-api', path: '/tmp/billing-api', kind: 'repo', createdAt: now - 86_000_000, lastOpenedAt: now - 60_000 });
const chat = makeSession({ id: 's-chat', projectId: 'p1', title: 'Fix invoice rounding', status: 'idle', model: 'claude-opus-4-5', ...recent });
const long = makeSession({ id: 's-long', projectId: 'p1', title: 'Pull last night and show the diff', status: 'working', model: 'claude-opus-4-5', ...recent, lastEventAt: now - 45_000 });
const ask = makeSession({ id: 's-ask', projectId: 'p1', title: 'Delete the old export', status: 'needs_you', model: 'claude-opus-4-5', ...recent, lastEventAt: now - 30_000 });
const err = makeSession({ id: 's-err', projectId: 'p1', title: 'Run the invoice tests', status: 'error', model: 'claude-opus-4-5', lastError: 'Claude stopped with an error', ...recent });
const queued = makeSession({ id: 's-queue', projectId: 'p1', title: 'Hold the follow-up', status: 'working', model: 'claude-opus-4-5', ...recent, lastEventAt: now - 20_000 });
const bypass = makeSession({ id: 's-bypass', projectId: 'p1', title: 'Ship the rounding fix', status: 'idle', permissionMode: 'bypass', model: 'claude-opus-4-5', ...recent });
const stopped = makeSession({ id: 's-stop', projectId: 'p1', title: 'Stop the invoice pass', status: 'idle', model: 'claude-opus-4-5', ...recent });
const all = [chat, long, ask, err, queued, bypass, stopped];
const front: Record<string, string> = { chat: chat.id, long: long.id, approval: ask.id, error: err.id, queued: queued.id, bypass: bypass.id, stopped: stopped.id };

const diff = Array.from({ length: 18 }, (_, i) => (i % 2 ? `+  const next = rows.filter((r) => r.ok);` : `-  const next = rows.filter((r) => r.keep);`)).join('\n');
const said = (o: Parameters<typeof makeMessage>[0]) => makeMessage({ ts: now - 60_000, ...o });
const messages: Record<string, ReturnType<typeof makeMessage>[]> = {
  [chat.id]: [
    said({ sessionId: chat.id, role: 'user', ts: now - 80_000, parts: [textPart('Invoice totals are off by a cent. Find and fix it.')] }),
    said({ sessionId: chat.id, role: 'assistant', parts: [textPart('Totals used floating point. I switched the money math to integer cents and added a test.')] }),
    said({ sessionId: chat.id, role: 'system', parts: [{ type: 'context', usedTokens: 400_000, maxTokens: 1_000_000, percentage: 40 }] }),
  ],
  [long.id]: [
    said({ sessionId: long.id, role: 'user', parts: [textPart('Pull last night\'s data and show me the merge diff.')] }),
    said({ sessionId: long.id, role: 'assistant', parts: [{ type: 'tool_use', id: 'toolu_D', name: 'Bash', input: { command: 'git diff src/merge.ts', description: 'Show the merge diff' } }] }),
    said({ sessionId: long.id, role: 'assistant', parts: [{ type: 'tool_result', id: 'toolu_D', output: diff, isError: false }] }),
    said({ sessionId: long.id, role: 'assistant', parts: [textPart('The merge now keeps the host row when both sides changed the same id.')] }),
    said({ sessionId: long.id, role: 'system', parts: [{ type: 'context', usedTokens: 800_000, maxTokens: 1_000_000, percentage: 80 }] }),
  ],
  [ask.id]: [
    said({ sessionId: ask.id, role: 'user', parts: [textPart('Remove the old export folder.')] }),
    said({ sessionId: ask.id, role: 'assistant', parts: [{ type: 'tool_use', id: 'toolu_P', name: 'Bash', input: { command: 'rm -rf exports/2024' } }] }),
  ],
  [err.id]: [
    said({ sessionId: err.id, role: 'user', parts: [textPart('Run the invoice tests and fix what fails.')] }),
    said({ sessionId: err.id, role: 'assistant', parts: [{ type: 'tool_result', id: 'toolu_E', output: 'FAIL test/invoice.test.ts\nAssertionError: expected 10.005 to be 10.01', isError: true }] }),
  ],
  [queued.id]: [
    said({ sessionId: queued.id, role: 'user', parts: [textPart('Start the export. I will send the next step while you work.')] }),
    said({ sessionId: queued.id, role: 'assistant', parts: [textPart('Export is running.')] }),
    said({ sessionId: queued.id, role: 'user', parts: [textPart('Also write the rounding note in the changelog.')], queued: true, queuedAs: 'next' }),
  ],
  [bypass.id]: [
    said({ sessionId: bypass.id, role: 'user', parts: [textPart('Ship the rounding fix.')] }),
    said({ sessionId: bypass.id, role: 'assistant', parts: [textPart('Bypass is on, so I will not stop to ask before the next command.')] }),
  ],
  [stopped.id]: [
    said({ sessionId: stopped.id, role: 'user', ts: now - 50_000, parts: [textPart('Look at this invoice shot.'), { type: 'image', path: '/tmp/invoice-shot.png' }, { type: 'notice', kind: 'info', tone: 'warning', title: 'Cursor cannot take invoice-shot.png, so it stays on the message and was not sent.' }] }),
    said({ sessionId: stopped.id, role: 'assistant', parts: [textPart('I started on the rounding, then you stopped the turn.')] }),
    said({ sessionId: stopped.id, role: 'system', parts: [{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }] }),
  ],
};

const sid = front[scene];
const client = createFakeHost({
  'project.list': () => [project],
  'profile.list': () => [makeProfile()],
  'window.list': () => [{
    id: 'w1', bounds: { x: 0, y: 0, width: 1440, height: 900 }, projectIds: ['p1'], activeProjectId: 'p1',
    layout: {
      sidebarOpen: true,
      rightPanel: { open: false, tab: 'files' },
      nav: { expanded: ['p1'] },
      ...(sid ? { activeSessionByProject: { p1: sid } } : {}),
    },
  } as never],
  'session.list': () => (scene === 'empty' ? [] : all),
  'session.messages': ({ sessionId }) => ({
    messages: messages[sessionId] ?? [],
    pendingPermissions: sessionId === ask.id ? [makePermission({ id: 'perm1', sessionId: ask.id, input: { command: 'rm -rf exports/2024' } })] : [],
  }),
});

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <App client={client} store={createIdxStore('w1')} />
  </StrictMode>,
);
document.documentElement.dataset.captureReady = '0';
const mark = () => {
  if (document.querySelector('[role="form"][aria-label="Composer"], [role="status"]') === null && !document.body.innerText.trim()) return;
  document.documentElement.dataset.captureReady = '1';
};
setInterval(mark, 200);
