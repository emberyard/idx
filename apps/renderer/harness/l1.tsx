// IDX-1165 lane L1 picture harness (UNTRACKED; never commit). The real App on an in-memory fake host seeded for Settings pages group A.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/app/App';
import { initTheme } from '../src/theme/theme';
import { LABS, RENDERER } from '#config';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeProfile, makeProject } from '../src/test/fixtures';
import { setPreloadForTests, type IdxPreload } from '../src/host/preload';
import { installCapturePreload } from './preloadStub';
import '../src/styles.css';

const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
const section = q.get('section') ?? 'general';
const changed = q.get('variant') === 'changed';
localStorage.setItem(RENDERER.storage.theme, theme);
document.documentElement.dataset.theme = theme;
window.addEventListener('error', (e) => { if (!e.message.includes('ResizeObserver')) ((window as never as { __errors: string[] }).__errors ??= []).push(e.message); });
installCapturePreload();
const base = (await import('../src/host/preload')).preload();
const now = Date.now();
const H = 3_600_000;
setPreloadForTests(new Proxy(base as IdxPreload, {
  get(t, prop, r) {
    if (prop === 'listEditors') return async () => ['cursor', 'vscode', 'zed'];
    if (prop === 'dataPlan') return async () => ({
      productName: 'IDX',
      paths: [
        { label: 'Chats and settings', path: '/Users/demo/Library/Application Support/IDX/idx.db', exists: true },
        { label: 'Logs', path: '/Users/demo/Library/Logs/IDX', exists: true },
        { label: 'Backups', path: '/Users/demo/Library/Application Support/IDX/backups', exists: true },
        { label: 'Terminal history', path: '/Users/demo/Library/Application Support/IDX/terminals', exists: false },
      ],
      keychain: { service: 'IDX' },
    });
    return Reflect.get(t, prop, r);
  },
}));
initTheme();
const project1 = makeProject({ id: 'p1', name: 'Atlas web', path: '/Users/demo/code/atlas-web', kind: 'repo', createdAt: now - 30 * 86_400_000, lastOpenedAt: now - 60_000 });
const project2 = makeProject({ id: 'p2', name: 'Billing service', path: '/Users/demo/code/billing', kind: 'repo', createdAt: now - 60 * 86_400_000, lastOpenedAt: now - 3 * H });
const profiles = [makeProfile({ id: 'claude-max', label: 'Claude Max', provider: 'claude', kind: 'claude-subscription' })];
const hostSettings: Record<string, unknown> = { sandboxCleanupDays: 0, spendAlerts: {} };
if (changed) Object.assign(hostSettings, { keepAwake: 'never', notifyFinished: true, bypassNoticeEmail: 'me@example.com', spendAlerts: { dayUsd: 25 } });
if (changed) localStorage.setItem('idx.prefs', JSON.stringify({ newChatCli: 'gemini', tuning: { toastMs: 9000 }, linkSites: { 'github.com': 'panel' }, recapMinutes: 45 }));
const backup = (h: number, reason: string) => ({ name: `idx-${h}-${reason}.db`, bytes: 18_400_000 + h * 1000, createdAt: now - h * H, reason, schema: 24, usable: true });
const dev = (id: string, name: string, h: number, subscribed: boolean, custom: boolean) => ({ id, name, pairedAt: now - 20 * 86_400_000, lastSeenAt: now - h * H, lastVia: 'tailscale', connected: 0, appVersion: '0.1.78', alerts: { subscribed, channels: [], enabled: subscribed, kinds: { approval: true, finished: true, failed: true, stopped: custom ? false : true, supervisor: true, limit: true, bypass: true }, custom, ...(subscribed ? { lastSentAt: now - 2 * H } : {}) } });
const features = LABS.features.map((f) => ({ id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships, limited: { kind: 'projects' }, state: f.ships === 'on' ? 'on' : 'off', projects: [], cap: null, ...(f.retired ? { retired: true } : {}) }));
const results: Record<string, (p: any) => unknown> = {
  'project.list': () => [project1, project2], 'profile.list': () => profiles,
  'account.status': (p) => ({ id: p.id, state: 'signed-in', detail: 'Claude Max', checkedAt: now }), 'account.lastStatus': () => [],
  'claude.defaults': () => ({ permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true }),
  'settings.get': () => structuredClone(hostSettings),
  'settings.set': (p) => { Object.assign(hostSettings, p); return structuredClone(hostSettings); },
  'settings.reset': (p) => { for (const k of p.keys) delete hostSettings[k]; return structuredClone(hostSettings); },
  'phone.status': () => ({ enabled: true, lan: false, port: 4747, listening: 'loopback', lanUrls: [], tailscale: { installed: true, running: true, dnsName: 'mac.tail1234.ts.net', serving: true, serveCommand: 'x' }, devices: [dev('ph1', 'Pixel 9', 0.1, true, true), dev('ph2', 'iPhone 16', 5, false, false)] }),
  'db.status': () => ({ dir: '/Users/demo/Library/Application Support/IDX/backups', keep: 7, keepDefault: 7, keepMin: 1, keepMax: 30, shortenDays: 90, shortenDefault: 90, shortenMin: 30, shortenMax: 365, backups: [backup(1, 'daily'), backup(26, 'daily'), backup(50, 'before-update')], asides: 0, dbBytes: 488 * 1024 * 1024 }),
  'search.status': () => ({ enabled: true, state: 'ready', indexed: 9120, total: 9120 }),
  'recall.status': () => ({ enabled: true, state: 'ready', chats: 142, messages: 9120, bytes: 18_400_000, lastPassAt: now - H, unreadable: [] }),
  'usage.status': () => ({ enabled: true, rows: 5400, since: '2026-10-02' }), 'time.status': () => ({ enabled: true, rows: 5400, since: '2026-10-02', idleLimitMs: 300_000, open: 1 }),
  'worktree.copies': () => ({ copies: [{ sessionId: 's1', title: 'Fix login', branch: 'idx/fix-login', idle: true, bytes: 820 * 1024 * 1024, paths: ['/tmp/a/node_modules'] }, { sessionId: 's2', title: 'Docs pass', branch: 'idx/docs', idle: false, bytes: 0, paths: [] }] }),
  'labs.get': () => ({ features }),
  'host.version': () => ({ version: '0.1.78' }), 'session.list': () => [],
};
const KNOWN = new Set(Object.keys(results));
const host = createFakeHost(results as never);
const baseCall = host.call.bind(host);
host.call = (async (method: string, params: unknown) => { const v = await baseCall(method as never, params as never); if (v === undefined && !KNOWN.has(method)) return {}; return v; }) as never;
const store = createIdxStore('w1', { connection: 'open', projects: { p1: project1, p2: project2 }, profiles, windowProjectIds: ['p1', 'p2'], activeProjectId: 'p1', sidebarOpen: true, view: 'settings', settingsSection: section as never, settingsReturn: 'chat' });
(window as never as { __t: unknown }).__t = { store, host };
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><App client={host} store={store} /></StrictMode>);
document.documentElement.dataset.capture = 'ready';
