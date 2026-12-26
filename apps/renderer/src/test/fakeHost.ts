import { methods, type SafetyPrefsSnapshot } from '@idx/protocol/schemas';
import type { ConnectionStatus, EventMap, HostClient, RpcMap } from '../host/rpc';

type Handlers = {
  [M in keyof RpcMap]?: (params: RpcMap[M]['params']) => RpcMap[M]['result'] | Promise<RpcMap[M]['result']>;
};
export interface FakeHost extends HostClient {
  calls: { method: keyof RpcMap; params: unknown }[];
  emit<E extends keyof EventMap>(event: E, payload: EventMap[E]): void;
  setStatus(s: ConnectionStatus): void;
  handlers: Handlers;
}

const DEFAULTS: Partial<Record<keyof RpcMap, unknown>> = {
  'session.mergedPrs': [],
  'session.suggest': [],
  'project.list': [], 'session.list': [], 'session.messages': { messages: [], pendingPermissions: [] }, 'session.commands': [],
  'session.models': [], 'session.diff': [], 'files.tree': [], 'files.gitStatus': { known: false, files: {} }, 'files.scan': { entries: [], truncated: false }, 'attention.list': [], 'snooze.list': [], 'annotate.list': [], 'jira.chat': null, 'pr.status': null, 'jira.status': { enabled: false, configured: false, site: null, email: null, tokenHint: null },
  'window.list': [], 'view.list': [], 'profile.list': [], 'host.version': { version: '0.0.0-test' },
  'limitResume.list': [],
  'restart.cutOff': { at: null, items: [] }, 'restart.preview': { chats: [], commands: [] }, 'restart.cutOffDismiss': undefined,
  'running.list': { enabled: true, checkedAt: 1, items: [], truncated: false, counts: { total: 0, flagged: 0, long: 0, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 0 }, limits: { longHours: 6, silentMinutes: 30, tokenThousands: 5000 } },
  'session.runningVersion': { agent: null, started: null, newer: null },
  'orchestration.waiting': { rows: [] },
  'orchestration.links': { rows: [] },
  'agentUpdates.get': { rows: [], running: false, done: 0, total: 0, current: null, checkedAt: null }, 'agentUpdates.run': { rows: [], running: false, done: 0, total: 0, current: null, checkedAt: null },
  'agentUpdates.inventory': [], 'acpAgents.list': [], 'acpAgents.catalog': [],
  'settings.get': { sandboxCleanupDays: 0 }, 'session.search': [], 'search.status': { enabled: true, state: 'ready', indexed: 0, total: 0 }, 'prompt.history': [], 'secrets.status': { state: 'keychain', sealed: false, keyRequested: false },
  'output.list': [], 'output.preview': { id: 'out', kind: 'markdown', name: 'note.md', sourceGone: false, text: '' }, 'output.reveal': { ok: true }, 'output.open': { ok: true }, 'output.continue': { projectId: '00000000-0000-4000-8000-000000000001', text: '', name: 'note.md' },
  'claude.defaults': { permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true },
  'account.localOffer': { models: [] },
  'shellEnv.status': null, 'session.terminalChats': [], 'session.phoneState': { status: 'off' }, 'session.cancelQueued': { cancelled: true }, 'session.promoteQueued': { state: 'now', messageId: 'promoted' }, 'session.reorderQueued': { order: [], read: [] }, 'session.restorePaused': { restored: true }, 'session.transcript': { available: false, messages: [] },
  'account.models': { models: [], source: 'none' }, 'account.usage': [], 'account.details': [],
  'compare.canCopy': { copies: false }, 'compare.list': { enabled: false, runs: [] },
  'otherFiles.ask': { asks: [] }, 'otherFiles.decide': { outcome: 'skipped' }, 'otherFiles.list': { entries: [] }, 'trust.rules': { rules: [] }, 'permissions.macos': { platform: 'darwin', fullDisk: 'unknown' }, 'permissions.openPane': { ok: true }, 'approvals.focus': { ok: true }, 'approvals.log': { entries: [], alwaysAsk: [] }, 'mcp.status': { sessionId: null, servers: [] },
  'usage.status': { enabled: true, rows: 0, since: null },
  'signals.pending': { on: true, doc: null },
  'time.insights': { now: 0, from: 0, to: 1, enabled: true, since: null, turns: [], waits: { total: { n: 0, median: null, p90: null }, byWhere: { mac: { n: 0, median: null, p90: null }, phone: { n: 0, median: null, p90: null }, dismissed: { n: 0, median: null, p90: null }, auto: { n: 0, median: null, p90: null } }, byCause: { permission: { n: 0, median: null, p90: null }, question: { n: 0, median: null, p90: null }, error: { n: 0, median: null, p90: null } }, byDay: [], open: 0, oldestOpenSince: null }, jobs: [], releases: [], coverage: [] },
  'smoke.last': { enabled: false, runs: [] },
  'outside.list': { projectId: '00000000-0000-4000-8000-000000000000', allowed: false, chats: [], hiddenCount: 0, unreadable: [], scannedAt: 0 },
  'recall.search': [], 'recall.recent': [], 'recall.folders': [], 'recall.counts': { known: false, folders: [] }, 'recall.status': { enabled: true, state: 'ready', chats: 0, messages: 0, bytes: 0, lastPassAt: null, unreadable: [] },
  'project.cards': { cards: [], refreshing: 0 },
  'syncCheck.run': { enabled: false, ranAt: null, findings: [], more: 0, notes: [], counts: { projects: 0, commits: 0, chats: 0 } },
  'found.list': { enabled: false, cap: null, folders: [], ignored: 0, scan: { running: false, startedAt: null, finishedAt: null, dirsListed: 0, reading: 0, partial: false, skippedHuge: 0, error: null } },
  'labs.get': { features: [] }, 'rollback.losses': { chatsStarted: 0, chatsWithNewMessages: 0, titles: [] },
  // IDX-1166 (wave 5): fixtures for the review and ship methods, so the Changes view and the turn-end card run before the host lanes land.
  // The shapes are the "not available yet" ones the spec allows: an empty scope with `unavailable`, no repository, no PR. Tests override per call.
  'session.changes': { source: 'git', files: [], base: { label: '', at: null, sha: null }, chatFiles: [], truncated: false, unavailable: 'Not available yet' },
  'review.get': { accepted: [], comments: [], note: null, fixSends: 0, shipHold: false },
  'review.accept': {},
  'git.status': { repo: false, branch: '', copy: false, protected: false, defaultBranch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, lastCommit: null },
  'git.commitPlan': { files: [], secrets: [], draft: { subject: '', body: '' }, branch: { name: '', protected: false, suggested: '' }, otherWriter: null, identity: true },
  'git.undoCommit': {}, 'pr.checks': null, 'pr.failureReport': { text: '', failing: 0 }, 'pr.rerunFailed': {}, 'pr.shipHold': {},
  'yantra.detect': { found: false }, 'yantra.projects': { found: false, projects: [] },
  'toolbox.status': { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] },
  'toolbox.scan': { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] },
  'toolbox.import': { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] },
  'toolbox.trust': { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] },
  'toolbox.trustImported': { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] },
  'toolbox.secretDecide': { intro: '', nextChat: '', servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] },
};

/**
 * ticket 412: an in-memory stand-in for the host's safety prefs. It runs the REAL protocol schemas on every call, so a wrong
 * shape (an unknown level, a stray key, a non-boolean) throws like the host would, and it applies the same key-by-key rules
 * and the same "imported once, host wins" rule as `SafetyPrefsService`.
 */
export function fakeSafety(initial: Partial<SafetyPrefsSnapshot> = {}): Handlers & { snapshot(): SafetyPrefsSnapshot } {
  const st: SafetyPrefsSnapshot = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: null, imported: true, ...initial };
  const apply = (p: Record<string, unknown>, overwrite: boolean): void => {
    for (const [k, v] of Object.entries((p['trustByProject'] ?? {}) as Record<string, string | null>)) { if (v === null) delete st.trustByProject[k]; else if (overwrite || !(k in st.trustByProject)) st.trustByProject[k] = v as never; }
    for (const [k, v] of Object.entries((p['bypassConfirmed'] ?? {}) as Record<string, boolean>)) { if (!v) delete st.bypassConfirmed[k]; else if (overwrite || !(k in st.bypassConfirmed)) st.bypassConfirmed[k] = true; }
    for (const k of ['alwaysBypass', 'alwaysBypassIntroduced'] as const) if (p[k] !== undefined && (overwrite || !st[k])) st[k] = p[k] as boolean;
    if (p['defaultMode'] !== undefined && (overwrite || st.defaultMode === null)) st.defaultMode = p['defaultMode'] as never;
  };
  return {
    snapshot: () => structuredClone(st),
    'safety.get': () => structuredClone(st),
    'safety.set': (params) => { apply(methods['safety.set'].params.parse(params), true); return structuredClone(st); },
    'safety.import': (params) => { if (!st.imported) { apply(methods['safety.import'].params.parse(params), false); st.imported = true; } else methods['safety.import'].params.parse(params); return structuredClone(st); },
  };
}

export function createFakeHost(handlers: Handlers = {}): FakeHost {
  handlers = { ...fakeSafety(), ...handlers };
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const statusListeners = new Set<(s: ConnectionStatus) => void>();
  const host: FakeHost = {
    calls: [],
    handlers,
    async call(method, params) {
      host.calls.push({ method, params });
      const h = host.handlers[method] as ((p: unknown) => unknown) | undefined;
      return (h ? await h(params) : structuredClone(DEFAULTS[method])) as never;
    },
    on(event, handler) {
      const set = listeners.get(event) ?? new Set();
      set.add(handler as (p: unknown) => void);
      listeners.set(event, set);
      return () => set.delete(handler as (p: unknown) => void);
    },
    onStatus(handler) {
      statusListeners.add(handler);
      return () => statusListeners.delete(handler);
    },
    close() {},
    emit(event, payload) {
      listeners.get(event)?.forEach((l) => l(payload));
    },
    setStatus(s) {
      statusListeners.forEach((l) => l(s));
    },
  };
  return host;
}
