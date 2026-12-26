import type { ToolboxItemView, ToolboxStatus } from '@idx/protocol/schemas';
import { appIdentity, CAPTURE_FIXTURE, CLI_BRIDGE, HEALTH, LABS, LESSONS, PHONE_REMOTE, RENDERER, type LabFeature } from '#config';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import type { CliBridgeState, LabRow, McpAuditRow } from '@idx/protocol/schemas';
import { resolveRules } from '@idx/protocol/working-rules';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient, HostSettings } from '../src/host/rpc';
import { preload, setPreloadForTests, type MainDiagnostics, type UpdateStatus } from '../src/host/preload';
import type { DataPlan } from '@idx/desktop/bridge';
import { EMPTY_LEARN } from '../src/keys/hintEngine';
import { CONTROL_GROUPS } from '@idx/protocol/config-control';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';

/** IDX-1271 phase 2: a lead agent's morning, real-shaped: what Settings > Connections shows under Agent activity and Memory waiting for you. */
function agentsState(long: boolean): CliBridgeState {
  const t = Date.now();
  const min = 60_000;
  const lead = { caller: 'c-lead', verified: true, callerTitle: long ? 'Lead: overhaul the Details column and the pane workspace for the 2560 window, then review every worker picture' : 'Lead: ship the pane workspace', callerCli: 'claude' };
  const row = (id: number, ago: number, tool: string, outcome: string, extra: Partial<McpAuditRow> = {}): McpAuditRow => ({ id, at: t - ago * min, tool, group: CONTROL_TOOLS.find((x) => x.name === tool)?.group ?? 'read', ms: 4, target: null, count: 1, outcome, ...lead, ...extra });
  return {
    on: true, readTools: true, writeSettings: false, readChats: true, projectMemory: true,
    groups: Object.entries(CONTROL_GROUPS).map(([id, g]) => {
      const on = id === 'read' || id === 'chatText' || id === 'memory' || id === 'orchestrate';
      return { id, setting: g.setting, label: g.label, help: g.help, on, isDefault: on === g.default };
    }),
    command: 'claude mcp add idx --scope user -- /Applications/IDX.app/Contents/MacOS/IDX idx-mcp --data-dir ~/Library/Application Support/IDX',
    tools: CONTROL_TOOLS.map((x) => ({ name: x.name, kind: x.effect === 'read' ? 'read' as const : 'write' as const, help: x.help, group: x.group, title: x.title })), later: [], allowed: [], changes: [],
    audit: [
      row(12, 1, 'idx_worker_stop', 'ok'),
      row(11, 2, 'idx_workers', 'ok', { count: 6 }),
      row(10, 3, 'idx_chat_wait', 'ok', { count: 3 }),
      row(9, 6, 'idx_worker_start', 'ok', { callerTitle: lead.callerTitle }),
      row(8, 7, 'idx_worker_start', 'not_allowed'),
      row(7, 8, 'idx_memory_propose', 'ok', { caller: 'c-cur', callerTitle: 'Fix the Cursor usage meter', callerCli: 'cursor' }),
      row(6, 9, 'idx_swarm', 'ok', { count: 14 }),
      row(5, 12, 'idx_worker_start', 'needs_person'),
      (({ callerTitle: _t, callerCli: _c, ...r }) => r)(row(4, 15, 'idx_worker_start', 'not_verified', { caller: 'c-term', verified: false })),
      row(3, 18, 'idx_accounts_list', 'ok', { caller: 'c-kimi', callerTitle: 'Kimi limits reader', callerCli: 'kimi' }),
      row(2, 21, 'idx_memory_search', 'ok', { caller: 'c-gem', callerTitle: 'Gemini: live check of the phone pairing', callerCli: 'gemini' }),
      row(1, 26, 'idx_swarm', 'rate_limited'),
      row(0, 40, 'idx_about', 'ok'),
    ],
    memoryPending: [
      { id: 'm1', scope: 'project', projectId: 'p1', project: 'idx', text: long ? 'Before every push run slot.sh pnpm check:pr in the worktree; never push to find out whether CI passes, because a failed run costs nine minutes and CI minutes are billed now.' : 'Before every push run check:pr in the worktree; never push to find out.', why: 'The lead was told twice tonight', state: 'pending', caller: 'c-lead', cli: 'claude', createdAt: t - 4 * min, decidedAt: null, expiresAt: null },
      { id: 'm2', scope: 'user', projectId: null, project: null, text: 'Judge screens in the dark theme first, at 2560×1440.', why: 'Said in the 05:41 voice note', state: 'pending', caller: 'c-lead', cli: 'claude', createdAt: t - 11 * min, decidedAt: null, expiresAt: null },
      { id: 'm3', scope: 'project', projectId: 'p1', project: 'idx', text: 'Grok workers need IDX-1272 on the machine before they start.', why: null, state: 'pending', caller: 'c-cur', cli: 'cursor', createdAt: t - 50 * min, decidedAt: null, expiresAt: null },
    ],
  };
}
import { useLearn } from '../src/keys/learnStore';
import { useSettingsSearch } from '../src/settings/searchStore';
import { foldMemory } from '../src/store/foldMemory';
import type { IdxStore, SettingsSection } from '../src/store/store';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { DEFAULT_PREFS, usePrefs } from '../src/theme/prefs';

/** One Settings page, in one of the states a picture has to show. */
export type SettingsLabPage = SettingsSection;
export type SettingsLabMode = 'empty' | 'filled' | 'error' | 'long' | 'search' | 'search-none';
/** IDX-1356: a phone on this Wi-Fi asking to pair (the Mac prompt over a chat), or phones turned away (Settings ▸ Phone). */
/** ticket 1364 `portMoved`: Nightly beside the regular app (its stored port taken), encrypted listener only, no Tailscale, no phone yet. */
export type SettingsLabFind = 'request' | 'ignored' | 'portMoved' | 'defaultOn' | 'entry' | 'sheet';
/** ticket 1362: the scenes of a Mac nobody configured (phone access on, encrypted only, no phone yet). */
const DEFAULT_ON_SCENES: readonly SettingsLabFind[] = ['defaultOn', 'entry', 'sheet'];
/** A made-up QR-like matrix (three finder squares and a fixed pattern): demo data, not a working code. */
function labQr(): boolean[][] {
  const n = 29;
  const finder = (x: number, y: number) => {
    for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]] as const) {
      const dx = x - ox; const dy = y - oy;
      if (dx >= 0 && dx < 7 && dy >= 0 && dy < 7) return dx === 0 || dy === 0 || dx === 6 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
    }
    return null;
  };
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => finder(x, y) ?? ((x * 7 + y * 13 + x * y) % 5 < 2)));
}

const LONG_NAME = 'Northwind platform team shared account name that should stay on one line';
const LONG_HOST = 'northwind-platform-internal-tools.billing.example.com';
const LONG_EMAIL = 'ada.lovelace.platform-team.notifications@northwind-internal.example.com';
const LONG_PATH = '/Users/name/Library/Application Support/IDX/northwind-platform-team/shared/accounts/claude/bin/claude';
const LONG_RULE = 'Bash(pnpm --dir /Users/name/Library/Application\\ Support/IDX/northwind-platform-team test:affected)';
const NONE = 'zzzz-not-a-setting';

/** A query that hits this page's own words. Keyboard uses its filter instead, because Settings search replaces the page. */
const SEARCH_QUERY: Record<SettingsSection, string> = {
  mac: 'keep awake',
  general: 'chat titles',
  notifications: 'email',
  appearance: 'theme',
  shortcuts: 'new',
  profiles: 'claude',
  connections: 'jira',
  phone: 'phone',
  rules: 'rules',
  permissions: 'bypass',
  data: 'backup',
  labs: 'labs',
  diagnostics: 'health',
  about: 'version',
};

const rich = (mode: SettingsLabMode): boolean => mode === 'filled' || mode === 'long';

const fromFeature = (f: LabFeature, state?: LabRow['state']): LabRow => ({
  id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships,
  limited: f.limited.kind === 'projects' ? { kind: 'projects' } : { kind: 'cap', unit: f.limited.unit, default: f.limited.default, min: f.limited.min, max: f.limited.max },
  state: state ?? f.ships, projects: [], cap: null, ...(f.retired ? { retired: true } : {}),
});

function labsFor(page: SettingsLabPage, mode: SettingsLabMode): { features: LabRow[] } {
  if (!rich(mode)) return { features: [] };
  if (page === 'labs') {
    return {
      features: LABS.features.map((f, i) => fromFeature(
        f,
        f.id === CLI_BRIDGE.labId || (!f.retired && f.id !== CLI_BRIDGE.labId && i < 2) ? 'on' : f.ships,
      )),
    };
  }
  const on = new Set<string>();
  if (page === 'connections') on.add(CLI_BRIDGE.labId);
  if (page === 'diagnostics') on.add(HEALTH.labId);
  if (page === 'rules') on.add(LESSONS.labId);
  if (on.size === 0) return { features: [] };
  return { features: LABS.features.filter((f) => on.has(f.id)).map((f) => fromFeature(f, 'on')) };
}

function hostSettings(page: SettingsLabPage, mode: SettingsLabMode): HostSettings {
  if (!rich(mode)) return { sandboxCleanupDays: 0 };
  const long = mode === 'long';
  return {
    sandboxCleanupDays: 14,
    tidyEmptyChats: true,
    keepAwake: 'always',
    notifySound: true,
    notifyFinished: true,
    bypassNoticeEmail: long ? LONG_EMAIL : 'ada@example.com',
    emailDomain: long ? LONG_HOST : 'example.com',
    emailSenders: {
      alerts: long ? LONG_EMAIL : 'IDX Alerts <alerts@example.com>',
      activity: 'IDX Activity <activity@example.com>',
    },
    spendAlerts: { dayUsd: 20, monthUsd: 150, chatUsd: 8, atMonthLimit: 'stop' },
    claudePath: long ? LONG_PATH : '/opt/homebrew/bin/claude',
    geminiPath: long ? LONG_PATH.replace(/claude$/, 'gemini') : '/opt/homebrew/bin/gemini',
    grokPath: '/opt/homebrew/bin/grok',
    cursorPath: '/opt/homebrew/bin/cursor-agent',
    workingRulesEnabled: true,
    workingRules: long && page === 'rules' ? { 'parallel-thinking': { text: LONG_RULE } } : { 'parallel-thinking': { on: true } },
    usageTracking: true,
  };
}

const processesEmpty = {
  processes: [],
  terminals: { count: 0, rssBytes: 0 },
  totalRssBytes: 0,
  idleStopMinutes: 30,
  maxLive: 4,
  budget: { automatic: true, pressure: 'normal' as const, totalBytes: 16_000_000_000, availableBytes: 8_000_000_000, perChatBytes: 2_000_000_000, maxBytes: 8_000_000_000 },
};

const cliMissing = { found: false, tried: [] as string[], signedIn: null as boolean | null };
const geminiMissing = { found: false, tried: [] as string[], auth: 'none' as const, agyFound: false };
const grokMissing = { found: false, tried: [] as string[], auth: 'none' as const };
const cursorMissing = { found: false, tried: [] as string[] };
const dshMissing = { found: false, tried: [] as string[], keyFound: false, enabled: false };

function foundCli(bin: string, long: boolean) {
  return {
    found: true,
    path: long ? `${LONG_PATH.replace(/claude$/, bin)}` : `/opt/homebrew/bin/${bin}`,
    tried: [] as string[],
    source: 'common' as const,
    version: long ? '1.2.3-northwind-platform-team-internal-build' : '1.2.3',
    signedIn: true,
    auth: 'login' as const,
    agyFound: false,
    keyFound: true,
  };
}

const phoneOff = {
  enabled: false,
  lan: false,
  port: PHONE_REMOTE.defaultPort,
  listening: 'off' as const,
  lanUrls: [] as string[],
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [] as { id: string; name: string; pairedAt: number; connected: number }[],
};

function instructions(page: SettingsLabPage, mode: SettingsLabMode, scope: 'user' | 'project') {
  const show = page === 'rules' && rich(mode);
  const path = mode === 'long' ? `${LONG_PATH}/CLAUDE.md` : '/Users/name/.claude/CLAUDE.md';
  return {
    scope,
    projectId: scope === 'project' ? 'p1' : null,
    source: show ? { path, rel: 'CLAUDE.md', tokens: 420 } : null,
    problem: null,
    secrets: [] as string[],
    rows: show ? [{
      cli: 'gemini' as const,
      name: mode === 'long' ? LONG_NAME : 'Gemini',
      how: 'rule-file' as const,
      confidence: 'docs' as const,
      note: 'Loads a rules file',
      status: 'in-sync' as const,
      file: path,
      canApply: false,
      undoId: null,
    }] : [],
  };
}

function mainDiagnostics(mode: SettingsLabMode): MainDiagnostics {
  const long = mode === 'long';
  const filled = rich(mode);
  return {
    app: { name: 'IDX', version: long ? '0.1.78-northwind-platform-team-internal' : '0.1.78', flavor: 'dev', packaged: false },
    runtime: { electron: '44.7.0', chrome: '150.0', node: '24.1.0', v8: '15.0' },
    os: { platform: 'darwin', release: '25.5.0', arch: 'arm64' },
    dataDir: long ? LONG_PATH : '~/Library/Application Support/IDX',
    main: { pid: 10, uptimeMs: 60_000, rssBytes: 200 * 1024 * 1024 },
    host: {
      pid: 11,
      restarts: filled ? 1 : 0,
      lastDown: filled ? { ts: Date.now() - 3_600_000, reason: 'exit code=null signal=SIGSEGV' } : null,
    },
    startupMs: filled ? 730 : 120,
    disk: { totalBytes: 50 * 1024 * 1024, parts: [{ label: 'Database', bytes: filled ? 40 * 1024 * 1024 : 0 }, { label: 'Logs', bytes: filled ? 10 * 1024 * 1024 : 0 }] },
    crashDumps: 0,
    logs: [{ name: 'main.jsonl', bytes: filled ? 2048 : 0 }],
    errorsThisWeek: filled ? 2 : 0,
    errors: filled ? [{
      id: 'e1', ts: Date.now() - 3_600_000, count: 2, version: '0.1.78', component: 'host', kind: 'exit',
      message: long ? `IDX in the background stopped while reading ${LONG_PATH}` : 'IDX in the background stopped (exit code=null signal=SIGSEGV); restarting',
      context: { pid: 11 },
    }] : [],
  };
}

function dataPlan(mode: SettingsLabMode): DataPlan {
  const path = mode === 'long' ? LONG_PATH : '/Users/name/Library/Application Support/IDX';
  return {
    productName: 'IDX',
    paths: [
      { path, label: 'Data folder', exists: mode !== 'empty' },
      { path: '/Users/name/Library/Preferences/dev.example.idx.plist', label: 'Preferences', exists: mode !== 'empty' },
    ],
    keychain: { service: 'IDX Safe Storage', account: 'IDX Key' },
  };
}

function updateStatus(mode: SettingsLabMode): UpdateStatus {
  if (mode === 'error') return { state: 'error', message: 'Could not reach the update server', failedAt: Date.now() };
  if (mode === 'long') return { state: 'available', version: '0.1.90-northwind-platform-team-internal-preview' };
  if (mode === 'filled') return { state: 'available', version: '0.1.90' };
  return { state: 'idle' };
}

let preloadReady = false;

/** The capture preload answers the wrong shape for the Data plan and Diagnostics. Patch those, and About's update line. */
function installLabPreload(page: SettingsLabPage, mode: SettingsLabMode): void {
  if (!preloadReady) {
    installCapturePreload();
    preloadReady = true;
  }
  const base = preload();
  const failData = page === 'data' && mode === 'error';
  const failDiag = page === 'diagnostics' && mode === 'error';
  setPreloadForTests(new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'productName') return appIdentity('dev').productName;
      if (prop === 'dataPlan') {
        return () => (failData ? Promise.reject(new Error('Could not read where IDX keeps its data.')) : Promise.resolve(dataPlan(mode)));
      }
      if (prop === 'obs') {
        const obs = Reflect.get(target, prop, receiver) as object;
        return new Proxy(obs, {
          get(inner, key, innerReceiver) {
            if (key === 'diagnostics') {
              return () => (failDiag ? Promise.reject(new Error('Diagnostics did not answer.')) : Promise.resolve(mainDiagnostics(mode)));
            }
            return Reflect.get(inner, key, innerReceiver);
          },
        });
      }
      if (prop === 'update' && page === 'about') {
        const update = Reflect.get(target, prop, receiver) as object;
        return new Proxy(update, {
          get(inner, key, innerReceiver) {
            if (key === 'getStatus') return () => Promise.resolve(updateStatus(mode));
            return Reflect.get(inner, key, innerReceiver);
          },
        });
      }
      return Reflect.get(target, prop, receiver);
    },
  }));
}

/**
 * Boot calls `usePrefs.update`, and that merge keeps whatever is already in localStorage for every key it did not
 * just change. Write the picture's prefs there first, or a filled Appearance page paints the defaults.
 */
function applyPrefs(page: SettingsLabPage, mode: SettingsLabMode): void {
  const long = mode === 'long';
  const show = rich(mode);
  const next = {
    ...DEFAULT_PREFS,
    firstRunSeen: true,
    putAwayMigrated: 1,
    ...(page === 'appearance' && show ? { displaySize: 'comfortable' as const, cliMarkColour: false, chatWidth: 'wide' as const, detailLevel: 'everything' as const } : {}),
    ...(page === 'general' && show ? { newChatCli: 'claude' as const, chatWidth: 'wide' as const, detailLevel: 'everything' as const } : {}),
    ...(page === 'general' && long ? { linkSites: { [LONG_HOST]: 'browser' as const } } : {}),
  };
  usePrefs.setState(next);
  try { localStorage.setItem(RENDERER.storage.prefs, JSON.stringify(next)); } catch { /* the in-memory copy still paints */ }
}

function seedLocal(page: SettingsLabPage, mode: SettingsLabMode): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('idx.folds.')) localStorage.removeItem(key);
    }
  } catch { /* the pictures still reset the in-memory folds */ }
  foldMemory.clear('settings');
  applyPrefs(page, mode);
  const muted = page === 'shortcuts' && rich(mode) ? { palette: true as const, 'shortcuts.guide': true as const, 'chat.new': true as const } : {};
  useLearn.setState({ state: { ...EMPTY_LEARN, muted } });
  const query = page === 'shortcuts' ? '' : mode === 'search' ? SEARCH_QUERY[page] : mode === 'search-none' ? NONE : '';
  useSettingsSearch.setState({ query, active: null, chosen: null, picked: false });
}

function build(page: SettingsLabPage, mode: SettingsLabMode, find?: SettingsLabFind): { host: HostClient; store: IdxStore; askToPair: () => void } {
  installLabPreload(page, mode);
  seedLocal(page, mode);
  const now = Date.now();
  const long = mode === 'long';
  const project = makeProject({ id: 'p1', name: long && page === 'connections' ? LONG_NAME : 'Repo', path: long ? LONG_PATH : '/tmp/idx-lab/repo', kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const personal = makeProfile({
    id: 'personal',
    label: long && page === 'profiles' ? LONG_NAME : 'Personal',
    provider: 'claude',
    kind: 'claude-subscription',
  });
  const work = makeProfile({ id: 'work', label: 'Work', provider: 'gemini', kind: 'gemini-google' });
  const profiles = page === 'profiles' && (mode === 'empty' || mode === 'error') ? [] : page === 'profiles' && rich(mode) ? [personal, work] : [personal];
  const session = makeSession({
    id: 's1', projectId: 'p1', profileId: 'personal', title: 'Composer', kind: 'claude',
    permissionMode: 'accept-edits', status: 'idle',
    createdAt: now - CAPTURE_FIXTURE.hourMs, updatedAt: now - CAPTURE_FIXTURE.minuteMs, lastEventAt: now - CAPTURE_FIXTURE.minuteMs,
  });
  const user = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Make the message box flat and keep the time on the row.')], ts: now - CAPTURE_FIXTURE.twoMinMs });
  const assistant = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('The time stays on the row.')], ts: now - CAPTURE_FIXTURE.minuteMs });
  let settings = hostSettings(page, mode);
  const fail = (here: boolean, message: string) => {
    if (mode === 'error' && here) throw new Error(message);
  };
  const rulesState = () => {
    fail(page === 'rules', 'Could not read the working rules.');
    const rules = resolveRules({ enabled: settings.workingRulesEnabled, user: settings.workingRules });
    return { enabled: settings.workingRulesEnabled !== false, rules, pack: rules.filter((r) => r.on).map((r) => r.text).join('\n') };
  };
  // The request arrives while the owner is in a chat (after the app is up), so the prompt opens on top of what he is looking at.
  let asking = false;
  const phone = () => {
    fail(page === 'phone' || page === 'notifications', 'Could not read the phones.');
    if (!rich(mode) || (page !== 'phone' && page !== 'notifications')) return phoneOff;
    if (find && DEFAULT_ON_SCENES.includes(find)) {
      return {
        ...phoneOff, enabled: true, listening: 'loopback' as const, sealedPort: PHONE_REMOTE.defaultPort + 2,
        sealedUrls: [`http://192.168.1.20:${PHONE_REMOTE.defaultPort + 2}`], findOn: true, findPair: false, unencryptedHome: false, findName: 'Ada’s Mac Studio',
      };
    }
    if (find === 'portMoved') {
      return {
        ...phoneOff, enabled: true, listening: 'loopback' as const, port: 47640, wantedPort: PHONE_REMOTE.defaultPort, sealedPort: 47642,
        sealedUrls: ['http://192.168.1.20:47642'], plainHome: false, unencryptedHome: false, findOn: true, findPair: false, findName: 'Ada’s Mac Studio',
      };
    }
    return {
      enabled: true,
      lan: true,
      port: PHONE_REMOTE.defaultPort,
      listening: 'lan' as const,
      lanUrls: [long ? `http://${LONG_HOST}:${PHONE_REMOTE.defaultPort}` : `http://192.168.1.20:${PHONE_REMOTE.defaultPort}`],
      tailscale: {
        installed: true, running: true, serving: true, dnsName: long ? LONG_HOST : 'mac.tail1234.ts.net', selfLogin: 'ada@example.com',
        serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort),
      },
      // ticket 1347: the phone talks sealed on home Wi-Fi, so it is not named under the unencrypted home Wi-Fi switch.
      plainHome: true,
      devices: [{ id: 'd1', name: long ? LONG_NAME : 'iPhone', pairedAt: now - CAPTURE_FIXTURE.dayMs, lastSeenAt: now - CAPTURE_FIXTURE.minuteMs, lastVia: 'lan' as const, connected: 1, sealed: true, stepUp: true }],
      findName: 'Ada’s Mac Studio',
      findOn: true,
      findPair: false,
      ...(find === 'request' && asking ? { findRequest: { id: 'lab-find', name: 'Ana’s iPhone', choices: ['482913', '507264', '139856'], expiresAt: now + CAPTURE_FIXTURE.hourMs } } : {}),
      ...(find === 'ignored' ? {
        findIgnored: [
          { id: 'lab-x1', name: 'iPhone', at: now - 2 * CAPTURE_FIXTURE.hourMs },
          { id: 'lab-x2', name: long ? LONG_NAME : 'Pixel 9 Pro', at: now - CAPTURE_FIXTURE.dayMs },
        ],
      } : {}),
    };
  };
  const db = () => {
    fail(page === 'data', 'Could not read the backups.');
    const backup = {
      name: long ? 'idx-northwind-platform-team-shared-daily-v24.db' : 'idx-20261028T000000000Z-daily-v24.db',
      bytes: 1_500_000, createdAt: now - 3_600_000, reason: 'daily' as const, schema: 24, usable: true,
    };
    return {
      dir: long ? LONG_PATH : '/Users/name/Library/Application Support/IDX/backups',
      keep: 7, keepDefault: 7, keepMin: 1, keepMax: 60, shortenDays: 90, shortenDefault: 90, shortenMin: 30, shortenMax: 365,
      backups: rich(mode) && page === 'data' ? [backup] : [],
      asides: 0, dbBytes: rich(mode) ? 3_000_000 : 200_000, maintenance: null,
    };
  };
  const host = createFakeHost({
    'project.list': () => [project],
    'profile.list': () => profiles,
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'account.status': (p) => {
      fail(page === 'profiles', 'Could not check this account.');
      const row = profiles.find((x) => x.id === p.id);
      return { id: p.id, state: row ? 'signed-in' as const : 'unknown' as const, detail: row?.provider === 'gemini' ? 'Google · ada@example.com' : 'Claude Max · ada@example.com', checkedAt: now };
    },
    'account.lastStatus': () => {
      fail(page === 'profiles', 'Could not check the accounts.');
      return profiles.map((row) => ({ id: row.id, state: 'signed-in' as const, detail: row.label, checkedAt: now }));
    },
    'window.list': () => [{
      id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
      projectIds: ['p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: true, activeSessionByProject: { p1: 's1' }, rightPanel: 'closed', windowRole: 'detached' },
    } as never],
    'session.list': () => [session],
    'session.messages': () => ({ messages: [user, assistant], pendingPermissions: [] }),
    'attention.list': () => [],
    'voice.config': () => {
      fail(page === 'phone' || page === 'general', 'Speech to text could not be read.');
      const ready = rich(mode);
      return {
        enabled: true,
        engine: 'auto' as const,
        keyHint: ready ? '••••cdef' : null,
        modelPath: null,
        status: {
          ready,
          engine: ready ? 'local' as const : null,
          reason: ready ? null : 'noEngine' as const,
          maxSeconds: 300,
          maxBytes: VOICE_NOTES.maxBytes,
          chunkBytes: VOICE_NOTES.chunkBytes,
        },
        local: { binary: ready ? '/usr/local/bin/whisper' : null, model: null },
      };
    },
    'settings.get': () => {
      if (mode === 'error') throw new Error('Settings could not be read.');
      return settings;
    },
    'settings.set': (p) => {
      settings = { ...settings, ...p };
      return settings;
    },
    'labs.get': () => {
      if (mode === 'error' && page === 'labs') throw new Error('Labs could not be read.');
      return labsFor(page, mode);
    },
    'rules.get': () => rulesState(),
    'phone.status': () => phone(),
    'phone.startPairing': () => ({ code: 'K7PQ2M9X', url: `http://192.168.1.20:${PHONE_REMOTE.defaultPort + 2}/pair`, scan: `http://192.168.1.20:${PHONE_REMOTE.defaultPort + 2}/pair?s=${'D'.repeat(43)}&r=${'0f'.repeat(16)}#K7PQ2M9X`, expiresAt: Date.now() + 10 * CAPTURE_FIXTURE.minuteMs, qr: labQr() }),
    'trust.rules': () => {
      fail(page === 'permissions', 'Could not read the rules.');
      if (!rich(mode) || page !== 'permissions') return { rules: [] };
      return { rules: [{ projectId: 'p1', projectName: 'Repo', rule: long ? LONG_RULE : 'Bash(pnpm test)' }] };
    },
    'db.status': () => db(),
    'worktree.copies': () => ({
      copies: rich(mode) && page === 'data' ? [{
        sessionId: 's1', title: long ? LONG_NAME : 'Composer', branch: 'feat/settings', idle: true, bytes: 48_000_000,
        paths: ['node_modules', 'dist'],
      }] : [],
    }),
    'processes.list': () => {
      fail(page === 'diagnostics', 'IDX in the background did not answer.');
      if (!rich(mode) || page !== 'diagnostics') return processesEmpty;
      return {
        ...processesEmpty,
        processes: [{
          pid: 4242, kind: 'claude' as const, sessionId: 's1', title: long ? LONG_NAME : 'Composer', projectName: 'Repo',
          rssBytes: 180_000_000, processCount: 3, startedAt: now - 120_000, idleMs: 12_000,
        }],
        totalRssBytes: 180_000_000,
      };
    },
    'supervisor.list': () => ({ enabled: true, watching: rich(mode) && page === 'diagnostics' ? 1 : 0, checkedAt: now, chats: [] }),
    'diagnostics.info': () => {
      fail(page === 'diagnostics', 'IDX in the background did not answer.');
      return {
        hostVersion: '0.1.78', protocol: 1, nodeVersion: '24.1.0', pid: 11, uptimeMs: 60_000,
        memory: { rssBytes: 80_000_000, heapUsedBytes: 40_000_000 },
        sessions: { total: 1, live: rich(mode) ? 1 : 0, working: 0 },
        terminals: 0, sdk: { 'claude-agent-sdk': '1.2.3' }, dbBytes: 3_000_000,
      };
    },
    'metrics.week': () => ({ days: [], timings: {} }),
    'health.summary': (p) => ({
      window: p.window, now,
      groups: rich(mode) && page === 'diagnostics' ? [{
        level: 'error' as const,
        message: long ? `IDX in the background stopped while reading ${LONG_PATH}` : 'IDX in the background stopped',
        count: 2, firstTs: now - 3_600_000, lastTs: now - 60_000, explanation: 'It restarted on its own.',
      }] : [],
    }),
    'claude.check': () => {
      fail(page === 'profiles' || page === 'diagnostics', 'Could not check Claude Code.');
      return rich(mode) && (page === 'profiles' || page === 'diagnostics') ? { ...foundCli('claude', long), signedIn: true } : cliMissing;
    },
    'gemini.check': () => (rich(mode) && page === 'profiles' ? { ...foundCli('gemini', long), auth: 'google-login' as const, agyFound: true } : geminiMissing),
    'grok.check': () => (rich(mode) && page === 'profiles' ? { ...foundCli('grok', long), auth: 'login' as const } : grokMissing),
    'cursor.check': () => (rich(mode) && page === 'profiles' ? foundCli('cursor-agent', long) : cursorMissing),
    'kimi.check': () => (rich(mode) && page === 'profiles' ? foundCli('kimi', long) : cursorMissing),
    'opencode.check': () => (rich(mode) && page === 'profiles' ? foundCli('opencode', long) : cursorMissing),
    'dsh.check': () => (rich(mode) && page === 'profiles' ? { ...foundCli('dsh', long), keyFound: true, enabled: true } : dshMissing),
    'opencode.providers': () => ({ path: long ? `${LONG_PATH}/opencode.json` : '', providers: [] }),
    'mcp.status': () => {
      fail(page === 'connections', 'Could not read the MCP servers.');
      if (!rich(mode) || page !== 'connections') return { sessionId: 's1', servers: [] };
      return {
        sessionId: 's1',
        servers: [
          { name: long ? LONG_NAME : 'idx', status: 'connected', toolCount: 4, scope: 'user' },
          { name: 'jira', status: 'failed', toolCount: 0, error: 'Could not reach the server' },
        ],
      };
    },
    // IDX-1368: a full Toolbox (tool servers, skills, commands, plugins shared by every agent) on a filled Connections page.
    'toolbox.status': () => (page === 'connections' && mode === 'filled' ? demoToolbox() : { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] }),
    'mcp.state': () => (page === 'connections' && rich(mode) ? agentsState(long) : {
      on: rich(mode) && (page === 'connections' || page === 'labs'),
      readTools: true, writeSettings: false, readChats: false, projectMemory: true, groups: [],
      command: 'claude mcp add idx -- idx-mcp', tools: [], later: [], allowed: [], changes: [],
    }),
    'connections.overview': () => {
      fail(page === 'connections', 'Could not read connections.');
      if (!rich(mode) || page !== 'connections') {
        return {
          accounts: [], projects: [], clis: [], next: 'Nothing is connected yet.',
          phone: { paired: 0, names: [], reachable: false, address: 'Not paired', line: 'No phone is paired.' },
        };
      }
      return {
        accounts: [{ id: 'personal', label: long ? LONG_NAME : 'Personal', cli: 'Claude', signIn: 'Signed in', plan: 'Claude Max', lastCheck: 'Just now' }],
        projects: [{ id: 'p1', name: long ? LONG_NAME : 'Repo', servers: [{ name: long ? LONG_NAME : 'idx', state: 'Connected' }] }],
        phone: { paired: 1, names: [long ? LONG_NAME : 'iPhone'], reachable: true, address: long ? LONG_HOST : 'mac.tail1234.ts.net', line: 'Reachable on this network.' },
        clis: [{ id: 'claude', label: 'Claude Code', version: '2.1.295', hint: 'Signed in' }],
        next: 'Jira is connected.',
      };
    },
    'jira.status': () => (rich(mode) && page === 'connections'
      ? { enabled: true, configured: true, site: long ? `https://${LONG_HOST}` : 'https://northwind.atlassian.net', email: long ? LONG_EMAIL : 'ada@example.com', tokenHint: '••••1234' }
      : { enabled: false, configured: false, site: null, email: null, tokenHint: null }),
    'instructions.status': (p) => {
      fail(page === 'rules', 'Could not read shared instructions.');
      return instructions(page, mode, p.scope);
    },
    'lesson.search': () => {
      fail(page === 'rules', 'Could not read lessons.');
      return [];
    },
    'defaults.get': () => ({ on: false, items: [] }),
    'found.config': () => ({ roots: long && page === 'rules' ? [LONG_PATH] : [], excludes: [], depth: 3, isDefault: !long }),
    'shellEnv.status': () => (page === 'diagnostics' ? {
      source: 'login-shell' as const, shell: '/bin/zsh',
      path: long ? `${LONG_PATH}:/opt/homebrew/bin:/usr/bin:/bin` : '/opt/homebrew/bin:/usr/bin:/bin',
      resolvedAt: now, durationMs: 42, timedOut: false, imported: ['PATH'],
    } : null),
    'approvals.bypassLog': () => ({ entries: [] }),
    'usage.status': () => ({ enabled: true, rows: rich(mode) && page === 'data' ? 12 : 0, since: null }),
    'time.status': () => ({ enabled: true, rows: rich(mode) && page === 'data' ? 5 : 0, since: null, idleLimitMs: 180_000, open: 0 }),
  });
  const store = createIdxStore('w1', {
    connection: 'open',
    projects: { p1: project },
    profiles,
    windowProjectIds: ['p1'],
    activeProjectId: 'p1',
    sessions: { s1: session },
    activeSessionByProject: { p1: 's1' },
    messages: { s1: [user, assistant] },
    messagesLoad: { s1: { status: 'ready', error: null } },
    sidebarOpen: true,
    view: 'settings',
    settingsSection: page,
    settingsReturn: 'chat',
    draft: { model: 'claude-opus', mode: 'ask', profileId: profiles[0]?.id ?? null },
  });
  const askToPair = () => {
    asking = true;
    host.emit('phone.changed', phone() as never);
  };
  return { host, store, askToPair };
}

/**
 * The real Settings dialog, on the capture harness, for one page and one state.
 * Search with results and with none uses the Settings search box, except Keyboard, whose own filter is the search.
 */
export function LabSettings({ page, mode, find, folded = false }: { page: SettingsLabPage; mode: SettingsLabMode; find?: SettingsLabFind; /** Leave the Advanced fold closed (the page as it first opens). */ folded?: boolean }): ReactNode {
  const [boot] = useState(() => build(page, mode, find));
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      applyPrefs(page, mode);
      boot.store.setState(find === 'request' || find === 'entry' || find === 'sheet' ? { view: 'chat', activeProjectId: 'p1' } : { view: 'settings', settingsSection: page, settingsReturn: 'chat', activeProjectId: 'p1' });
    };
    put();
    return boot.store.subscribe(put);
  }, [boot, page, mode, find]);
  const [asked, setAsked] = useState(false);
  // ticket 1362: the entry point (focused, so its name shows) and Settings ▸ Phone, which it opens.
  useEffect(() => {
    if (find !== 'entry' && find !== 'sheet') return undefined;
    const id = window.setInterval(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-testid="phone-entry-button"]');
      if (boot.store.getState().boot.status !== 'ready' || !btn) return;
      window.clearInterval(id);
      if (find === 'sheet') btn.click();
      else btn.focus();
    }, 200);
    return () => window.clearInterval(id);
  }, [boot, find]);
  useEffect(() => {
    if (find !== 'request') return undefined;
    const id = window.setInterval(() => {
      if (boot.store.getState().boot.status !== 'ready' || !document.body.innerText.includes('The time stays on the row.')) return;
      window.clearInterval(id);
      boot.askToPair();
      setAsked(true);
    }, 200);
    return () => window.clearInterval(id);
  }, [boot, find]);
  useEffect(() => {
    if (page !== 'shortcuts' || (mode !== 'search' && mode !== 'search-none')) return undefined;
    const q = mode === 'search' ? 'new' : 'zzzznotasetting';
    const id = window.setInterval(() => {
      const input = document.querySelector<HTMLInputElement>('[data-testid="shortcut-filter"]');
      if (!input) return;
      const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      proto?.set?.call(input, q);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      window.clearInterval(id);
    }, 200);
    return () => window.clearInterval(id);
  }, [page, mode]);
  useEffect(() => {
    if (!rich(mode) || folded) return undefined;
    // The dialog is not in the document until boot finishes. Stopping on the first empty query leaves every fold closed.
    let left = 40;
    let calm = 0;
    const id = window.setInterval(() => {
      left -= 1;
      const dialog = document.querySelector('[data-settings-page]');
      const buttons = dialog ? [...dialog.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded="false"]')] : [];
      for (const button of buttons) button.click();
      // Three quiet ticks after the dialog is up: a fold that mounts a moment later still gets opened.
      if (dialog && buttons.length === 0) calm += 1;
      else calm = 0;
      if (left <= 0 || calm >= 3) window.clearInterval(id);
    }, 200);
    return () => window.clearInterval(id);
  }, [mode, folded]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={`settings-${page}-${mode}${find ? `-find-${find}` : ''}`}
      {...(find === 'request' ? { 'data-lab-ready': asked ? '1' : '0' } : {})}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}

/** IDX-1368: invented Toolbox content for the demo picture. */
function demoToolbox(): ToolboxStatus {
  const agents = [{ id: 'claude', name: 'Claude', on: true }, { id: 'codex', name: 'Codex', on: true }, { id: 'gemini', name: 'Gemini', on: true }, { id: 'grok', name: 'Grok', on: true }];
  const row = (id: string, kind: ToolboxItemView['kind'], name: string, about: string, over: Partial<ToolboxItemView> = {}): ToolboxItemView => ({
    id, kind, name, about, sourceLabel: 'Added in the app', scopeLabel: 'Every project', enabled: true, allAgents: true, agents,
    health: 'Connected', healthState: 'connected', tools: 0, notPortable: [], chatOff: false, keysNote: null, trusted: true, ...over,
  });
  return {
    intro: 'One list for every agent. Turn a tool on once and each agent gets it in its next chat.',
    nextChat: 'Changes reach each agent in its next chat.',
    servers: [
      row('ts-1', 'server', 'Issue tracker', 'Read and update issues', { tools: 12, commandLine: 'npx issue-tracker-server', sourceFile: '~/.claude.json', sourceLabel: 'Brought in from Claude' }),
      row('ts-2', 'server', 'Browser', 'Open pages, click and take pictures', { tools: 21, commandLine: 'npx browser-server --headless' }),
      row('ts-3', 'server', 'Database (read only)', 'Query the staging database', { tools: 4, commandLine: 'db-server --read-only', scopeLabel: 'API project', allAgents: false, agents: agents.map((a) => ({ ...a, on: a.id !== 'grok' })) }),
      row('ts-4', 'server', 'Design files', 'Read frames and export images', { tools: 9, healthState: 'remote', health: 'Remote', address: 'https://design.example/mcp', commandLine: null }),
    ],
    skills: [
      row('sk-1', 'skill', 'Release notes', 'Turns merged work into plain release notes'),
      row('sk-2', 'skill', 'Screenshot review', 'Checks pictures for clipped text and contrast'),
      row('sk-3', 'skill', 'Database migration', 'Writes a reversible migration with a test', { scopeLabel: 'API project' }),
    ],
    commands: [
      row('cm-1', 'command', '/review', 'Review the current changes for bugs'),
      row('cm-2', 'command', '/ship', 'Run checks, commit and open a pull request'),
    ],
    plugins: [],
    found: [],
    problems: [],
    agents: [
      { id: 'claude', name: 'Claude', how: 'Works natively', note: '' },
      { id: 'codex', name: 'Codex', how: 'Works natively', note: '' },
      { id: 'gemini', name: 'Gemini', how: 'Works natively', note: '' },
      { id: 'grok', name: 'Grok', how: 'Works through the app', note: '' },
    ],
    activity: [
      { at: Date.now() - 4 * 60_000, agent: 'Claude', tool: 'search_issues', item: 'Issue tracker' },
      { at: Date.now() - 11 * 60_000, agent: 'Codex', tool: 'screenshot', item: 'Browser' },
      { at: Date.now() - 26 * 60_000, agent: 'Gemini', tool: 'query', item: 'Database (read only)' },
    ],
  };
}
