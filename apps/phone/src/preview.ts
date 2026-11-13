import type { Connection } from './connection';
import { LAB_ID } from './link/constants';
import { setUseAnywhere } from './link/gate';
import { setPowers } from './link/powers';
import { NO_SAFETY, usePhone } from './store';
import { applyTheme, useV2, type ThemeChoice } from './v2';

/**
 * IDX-1037: a capture-only boot. `?preview=needs|quiet|running|settings|chat&theme=dark|light`
 * paints the real screens with a fixed Mac answer. It never opens a socket and never reads a real conversation.
 */
const NOW = Date.now();

const project = { id: 'p1', name: 'Phone', path: '/work/phone', kind: 'folder', archived: false, lastOpenedAt: NOW - 3_600_000, quick: false };
const session = (id: string, title: string, status: string, over: Record<string, unknown> = {}) => ({
  id, projectId: 'p1', profileId: 'a', kind: 'claude', title, status, createdAt: NOW - 86_400_000, updatedAt: NOW - 120_000,
  lastEventAt: NOW - 90_000, pinned: false, archived: false, preview: '', ...over,
});

const serious = {
  id: 'perm-1', sessionId: 'ship', tool: 'Bash', ts: NOW - 60_000, title: 'Delete the production database',
  displayName: 'Bash', description: 'dropdb prod', input: { command: 'dropdb prod' },
  risk: { level: 'serious', reason: 'This drops every table on the production database.' },
};
const lowAllow = {
  id: 'perm-low', sessionId: 'ship', tool: 'Bash', ts: NOW - 60_000, title: 'Read the log',
  displayName: 'Bash', description: 'tail log', input: { command: 'tail log' }, allowAlways: true,
  risk: { level: 'safe', reason: 'Reads a file.' },
};

let sceneName = 'needs';

function sceneOf(name: string) {
  const base = {
    conn: 'online' as const, projects: [project], profiles: [{ id: 'a', label: 'Work', provider: 'claude', kind: 'claude-subscription' }],
    snoozes: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: NOW, loadFailed: null, fromCache: false, lastOnlineAt: NOW, waiting: {},
  };
  if (name === 'quiet') return { ...base, sessions: {}, attention: [] };
  if (name === 'projects') return { ...base, projects: [], sessions: {}, attention: [] };
  if (name === 'folder') return {
    ...base,
    sessions: {
      ship: session('ship', 'Ship the phone inbox', 'idle', { preview: 'The suite finished.' }),
      run: session('run', 'Empty states', 'idle', { preview: 'Nothing is waiting in this one.', lastEventAt: NOW - 3_600_000 }),
    },
    attention: [],
  };
  if (name === 'error') return { ...base, sessions: {}, attention: [], loadedAt: null, loadFailed: 'The Mac did not answer.' };
  if (name === 'search') return {
    ...base,
    sessions: {
      ship: session('ship', 'Ship the phone inbox', 'idle', { preview: 'The suite finished.' }),
      run: session('run', 'Empty states', 'idle', { preview: 'Nothing is waiting in this one.', lastEventAt: NOW - 3_600_000 }),
    },
    attention: [],
  };
  if (name === 'queued') return { ...base, conn: 'offline' as const, sessions: { ship: session('ship', 'Ship the phone inbox', 'idle') }, attention: [] };
  if (name === 'running') {
    return {
      ...base,
      sessions: { run: session('run', 'Ship the phone inbox', 'working', { preview: 'Folding the tool steps and checking the empty states.', lastEventAt: NOW - 120_000 }) },
      attention: [],
    };
  }
  if (name === 'chat' || name === 'tools' || name === 'queued' || name === 'mode') {
    return {
      ...base,
      sessions: {
        ship: session('ship', 'Ship the phone inbox', 'idle', { preview: 'The suite finished.' }),
        ...(name === 'queued' ? {} : { older: session('older', 'Empty states', 'idle', { preview: 'Nothing is waiting in this one.', lastEventAt: NOW - 86_400_000 }) }),
      },
      attention: [],
    };
  }
  return {
    ...base,
    sessions: {
      ship: session('ship', 'Ship the phone inbox', 'needs_you'),
    },
    attention: [{ sessionId: 'ship', projectId: 'p1', kind: 'permission', since: NOW - 4 * 60_000 }],
    waiting: { ship: serious },
  };
}

export function previewCall(method: string, params: unknown): unknown {
  const p = (params ?? {}) as { limit?: number; id?: string };
  if (method === 'session.messages') {
    if (p.id === 'run' || (p.limit ?? 0) <= 1) return { messages: [], pendingPermissions: p.id === 'ship' ? [sceneName === 'passkey' ? lowAllow : serious] : [] };
    const tools = sceneName === 'tools';
    return {
      messages: [
        { id: 'u1', role: 'user', ts: NOW - 600_000, parts: [{ type: 'text', text: 'Ship the inbox. Keep the decision on one card.' }] },
        ...(tools ? [{ id: 'a0', role: 'assistant', ts: NOW - 550_000, parts: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'apps/phone/src/screens/Home.tsx' } }, { type: 'tool_result', id: 't1', isError: false, output: 'updated' }, { type: 'text', text: 'Folded the inbox so one request is the whole screen.' }] }] : []),
        { id: 'a1', role: 'assistant', ts: NOW - 500_000, parts: [{ type: 'text', text: 'The suite finished. Three files changed in the phone inbox, and the answer uses the width of the column.' }] },
      ],
      pendingPermissions: [],
    };
  }
  if (method === 'session.result' || method === 'session.results') return method === 'session.results' ? [] : null;
  if (method === 'safety.get') return null;
  if (method === 'labs.get') {
    const anywhere = sceneName === 'link' || sceneName === 'passkey' || sceneName === 'reduced';
    return { features: anywhere ? [{ id: LAB_ID, state: 'on' }] : [] };
  }
  if (method === 'host.info' || method === 'phone.hello') return { version: '0.1.78', protocol: 12 };
  return {};
}

export function previewConnection(): Connection {
  return {
    state: 'online',
    start() { /* capture never dials the Mac */ },
    stop() { /* nothing was opened */ },
    async resume() { /* already seeded */ },
    onState() { return () => undefined; },
    onOnline() { return () => undefined; },
    on() { return () => undefined; },
    async call(method: string, params: unknown) { return previewCall(method, params); },
  } as unknown as Connection;
}

/** Reads `?preview=` and paints that scene. Returns false when this is a normal visit. */
export function bootPreview(): boolean {
  const q = new URLSearchParams(window.location.search);
  const name = q.get('preview');
  if (!name) return false;
  sceneName = name;
  const theme = q.get('theme');
  const choice: ThemeChoice = theme === 'light' || theme === 'dark' ? theme : 'dark';
  applyTheme(choice);
  useV2.setState({ on: true, checked: true, theme: choice, host: { version: '0.1.78', protocol: 12 }, usage: null, usageAt: null, models: {} });
  if (name === 'queued') window.localStorage.setItem('idx.phone.outbox', JSON.stringify({ ship: ['Ship the inbox once the Mac is back.'] }));
  if (name === 'passkey') {
    usePhone.setState(sceneOf('needs') as unknown as Partial<ReturnType<typeof usePhone.getState>>);
    usePhone.setState({ waiting: { ship: lowAllow }, attention: [{ sessionId: 'ship', projectId: 'p1', kind: 'permission', since: NOW - 4 * 60_000 }] } as unknown as Partial<ReturnType<typeof usePhone.getState>>);
  } else {
    usePhone.setState(sceneOf(name) as unknown as Partial<ReturnType<typeof usePhone.getState>>);
  }
  if (name === 'link' || name === 'passkey' || name === 'reduced') setUseAnywhere(true);
  if (name === 'passkey' || name === 'reduced') setPowers({ channel: 'relay', kind: 'browser' });
  const hash = name === 'settings' || name === 'link' ? (name === 'link' ? '#/link' : '#/settings') : name === 'projects' || name === 'folder' ? '#/projects' : name === 'chat' || name === 'tools' || name === 'queued' || name === 'mode' ? '#/c/ship' : name === 'bypass' ? '#/new-chat' : name === 'alerts' ? '#/alerts' : '#/';
  if (window.location.hash !== hash) window.location.hash = hash;
  return true;
}
