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
  'project.list': [], 'session.list': [], 'session.messages': { messages: [], pendingPermissions: [] }, 'session.commands': [],
  'session.models': [], 'session.diff': [], 'files.tree': [], 'files.scan': { entries: [], truncated: false }, 'attention.list': [],
  'window.list': [], 'view.list': [], 'profile.list': [], 'host.version': { version: '0.0.0-test' },
  'settings.get': { sandboxCleanupDays: 0 }, 'session.search': [], 'prompt.history': [], 'secrets.status': { state: 'keychain', sealed: false, keyRequested: false },
  'claude.defaults': { permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true },
  'shellEnv.status': null, 'session.terminalChats': [], 'session.phoneState': { status: 'off' }, 'session.cancelQueued': { cancelled: true }, 'session.reorderQueued': { order: [], read: [] }, 'session.takeReturned': [], 'session.transcript': { available: false, messages: [] },
  'account.models': { models: [], source: 'none' }, 'account.usage': [], 'account.details': [],
  'trust.folder': { claude: 'skipped', gemini: 'skipped' }, 'trust.rules': { rules: [] }, 'permissions.macos': { platform: 'darwin', fullDisk: 'unknown' }, 'permissions.openPane': { ok: true }, 'approvals.focus': { ok: true }, 'approvals.log': { entries: [], alwaysAsk: [] },
  'usage.status': { enabled: true, rows: 0, since: null },
  'yantra.detect': { found: false }, 'yantra.projects': { found: false, projects: [] },
};

export function createFakeHost(handlers: Handlers = {}): FakeHost {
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
