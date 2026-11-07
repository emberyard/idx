// Dev-only harness. Renders the real phone web app against a fake Mac.
// /shots/?s=approval|empty|one|error|queued|offline|resultfail&theme=dark|light#/chat/s2
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@idx/tokens/tokens.css';
import '../src/styles.css';
import { App } from '../src/app';
import { setChat, setHome, usePhone } from '../src/store';

const q = new URLSearchParams(location.search);
const S = q.get('s') ?? 'approval';
const route = q.get('route') ?? (S === 'empty' || S === 'one' || S === 'offline' ? '/' : S === 'usage' ? '/usage' : '/c/s2');
if (location.hash !== `#${route}`) history.replaceState(null, '', `${location.pathname}${location.search}#${route}`);

const now = Date.now();
let projects = [
  { id: 'p', name: 'idx', path: '/work/idx', kind: 'folder', createdAt: 1, lastOpenedAt: now, pinned: true, archived: false, quick: false },
];
const sess = (id: string, o: Record<string, unknown>) => ({
  id, projectId: 'p', profileId: 'a', kind: 'claude', title: 'Crop the hero', status: 'idle',
  createdAt: now - 5 * 3600_000, updatedAt: now, lastEventAt: now - 60_000, pinned: false, archived: false, permissionMode: 'ask', preview: 'Keep the face inside the frame', ...o,
});
let sessions = [sess('s2', { title: 'Allow the resize script', lastEventAt: now - 120_000 })];
let attention: Record<string, unknown>[] = [
  { sessionId: 's2', projectId: 'p', kind: 'permission', since: now - 120_000, summary: 'Run the resize' },
];
if (S === 'bare') { sessions = []; attention = []; }
if (S === 'running') {
  sessions = [sess('s2', { title: 'Crop the hero', status: 'working', lastEventAt: now - 45_000 })];
  attention = [];
}
if (S === 'empty' || S === 'offline') { sessions = []; attention = []; projects = []; }
if (S === 'one') { sessions = [sess('s2', { title: 'Crop the hero' })]; attention = []; }
if (S === 'queued') {
  sessions = [sess('s2', { title: 'Crop the hero', status: 'working', lastEventAt: now - 20_000 })];
  attention = [];
}
if (S === 'error') {
  sessions = [sess('s2', { title: 'Run the tests', status: 'error', lastEventAt: now - 7_000 })];
  attention = [];
}

const messages = () => {
  if (S === 'error') return [
    { id: 'e1', sessionId: 's2', role: 'user', ts: now - 9000, parts: [{ type: 'text', text: 'Run the full test suite and fix what fails.' }] },
    { id: 'e2', sessionId: 's2', role: 'assistant', ts: now - 8000, parts: [{ type: 'tool_use', id: 'tb1', name: 'Bash', input: { command: 'pnpm -r test' } }] },
    { id: 'e3', sessionId: 's2', role: 'tool', ts: now - 7000, parts: [{ type: 'tool_result', id: 'tb1', output: 'TypeError: Cannot read properties of undefined (reading token)\n at gateway.ts:120', isError: true }] },
  ];
  if (S === 'queued') return [
    { id: 'q1', sessionId: 's2', role: 'user', ts: now - 40_000, parts: [{ type: 'text', text: 'Crop the hero so a face stays in frame.' }] },
    { id: 'q2', sessionId: 's2', role: 'assistant', ts: now - 20_000, parts: [{ type: 'tool_use', id: 'tu1', name: 'Edit', input: { file_path: 'src/Hero.tsx' } }] },
    { id: 'q3', sessionId: 's2', role: 'user', ts: now - 5_000, queued: true, parts: [{ type: 'text', text: 'Also update the OG image when this finishes.' }] },
  ];
  return [
    { id: 'm1', sessionId: 's2', role: 'user', ts: now - 5000, parts: [{ type: 'text', text: 'Resize the hero for a small phone and tell me before you write files.' }] },
  ];
};
const perm = {
  id: 'perm1', sessionId: 's2', ts: now - 1000, tool: 'Bash', title: 'Run the resize',
  input: { command: 'node scripts/resize.mjs --all' },
  risk: S === 'serious'
    ? { level: 'serious', reason: 'This throws away commits that are not on the remote' }
    : { level: 'caution', reason: 'Runs a script in this project' },
  held: false, isQuestion: false, resolvedAs: null,
};
if (S === 'serious') {
  perm.title = 'Reset the branch';
  perm.input = { command: 'git reset --hard' };
  sessions = [sess('s2', { title: 'Reset the branch', lastEventAt: now - 120_000 })];
}

async function call(m: string, p: Record<string, unknown>): Promise<unknown> {
  if (S === 'resultfail' && m === 'session.result') throw new Error('connection reset');
  switch (m) {
    case 'project.list': return projects;
    case 'session.list': return sessions;
    case 'attention.list': return attention;
    case 'profile.list': return [{ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }];
    case 'snooze.list': return [];
    case 'safety.get': return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
    case 'session.results': return [];
    case 'labs.get': return { features: [] };
    case 'host.version': return { version: '0.1.78', protocol: 1 };
    case 'session.messages': return { messages: messages(), pendingPermissions: S === 'approval' || S === 'serious' ? [perm] : [] };
    case 'session.result': return null;
    case 'account.usage': return [];
    case 'phone.alerts.get': return { enabled: false, kinds: {}, subscribed: false };
    default: return {};
  }
}

type L = (x: unknown) => void;
const stateL = new Set<L>();
const onlineL = new Set<() => void>();
const conn = {
  state: S === 'offline' ? 'offline' : 'online',
  start() {
    const target = S === 'offline' ? 'offline' : 'online';
    conn.state = target;
    for (const l of stateL) l(target);
    if (target === 'online') for (const l of onlineL) l();
  },
  stop() { /* harness */ },
  retryNow() { /* harness */ },
  async resume() { return 'kept'; },
  call: (m: string, p: Record<string, unknown>) => (conn.state === 'online' ? call(m, p ?? {}) : Promise.reject(new Error('The Mac is not reachable.'))),
  on: () => () => undefined,
  onState: (l: L) => { stateL.add(l); return () => stateL.delete(l); },
  onOnline: (l: () => void) => { onlineL.add(l); return () => onlineL.delete(l); },
};

try {
  const online = S !== 'offline';
  usePhone.setState({ conn: online ? 'online' : 'offline', loadedAt: now, fromCache: false, lastOnlineAt: now });
  setHome({
    projects: projects as never,
    sessions: sessions as never,
    attention: attention as never,
    profiles: [{ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }] as never,
  }, now);
  if (route.startsWith('/c/')) setChat('s2', messages() as never, (S === 'approval' || S === 'serious' ? [perm] : []) as never);
  createRoot(document.getElementById('root')!).render(<StrictMode><App conn={conn as never} /></StrictMode>);
} catch (e) {
  document.body.textContent = e instanceof Error ? e.stack ?? e.message : String(e);
}
