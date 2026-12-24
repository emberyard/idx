import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { DEFAULT_SESSION_TITLE } from '@idx/protocol/config';
import { QUIT_GUARD } from '@idx/protocol/config-desktop';
import { dueSchedules, scheduleTitle } from '@idx/protocol/config-schedules';
import { jobsARestartCuts, keepsRunningLabels, restartCuts, type RunItem } from '@idx/protocol/run-watch';
import type { KeepAwakeWork } from '@idx/protocol/config';
import { BrowserDriveEvent, type BrowserDriveResult } from '@idx/protocol/browser-drive';
import { KeepAwakeWorkSchema, SecretsStatus, type EventName, type MethodName, type ScheduleItem } from '@idx/protocol/schemas';
import type { SecretsHost } from '../secrets/secret-key';
import type { SavedWindow, ViewKind, ViewRecord, ViewSpec } from '../windows/types';
import type { HostEndpoint } from './supervisor';

export type AttentionKind = 'permission' | 'question' | 'done' | 'error';
export interface AttentionItem {
  sessionId: string; projectId: string; kind: AttentionKind; since: string | number;
  /** IDX-403: the item's own line ("Background job failed: pull2.py"), when the host gave one. */
  summary?: string | undefined;
}
export interface ProjectSummary {
  id: string; name: string; archived: boolean; path?: string;
  /** IDX-159 (Dock menu): Pinned and Recent. Absent when the host sent none. */
  kind?: 'repo' | 'sandbox'; quick?: boolean; pinned?: boolean; pinRank?: number; lastOpenedAt?: number;
}
export interface PendingPermission { id: string; tool: string; input: unknown }

/** A usage limit or a waiting worker, for a banner and the menu bar. */
export interface InboxNotice {
  id: string;
  projectId: string;
  sessionId: string;
  kind: 'limit' | 'worker';
  title: string;
  body: string;
}

/** A worker the menu can list. A queued worker has no chat of its own yet. */
export interface WaitingWorker {
  childId: string;
  mainId: string;
  sessionId?: string;
  projectId: string;
  task: string;
  state: 'queued' | 'needs_you';
  createdAt: number;
}

/** The slice of the protocol RPC client the desktop uses. Adapted from @idx/protocol/rpc in protocol-client.ts. */
export interface RpcLike {
  /** Params are validated by the host's zod schema; results are re-validated by the mappers below. */
  call(method: MethodName, params: unknown): Promise<unknown>;
  on(event: EventName, cb: (payload: unknown) => void): () => void;
  onClose(cb: () => void): void;
  close(): void;
}
export type ClientFactory = (endpoint: HostEndpoint) => RpcLike;

export const HOST_EVENTS = ['attention.changed', 'project.changed'] as const;
export type HostEvent = (typeof HOST_EVENTS)[number];

export interface HostApi {
  connect(endpoint: HostEndpoint): void;
  close(): void;
  windowList(): Promise<SavedWindow[]>;
  windowRegister(w: SavedWindow): Promise<void>;
  windowSaveLayout(w: SavedWindow): Promise<void>;
  windowUnregister(id: string): Promise<void>;
  /** IDX-7: popped-out views (host-owned, one row per target). */
  viewList(): Promise<ViewRecord[]>;
  /** Places a view in `windowId`; an already placed target comes back with `existing: true` (never copied). */
  viewOpen(spec: ViewSpec, windowId: string, homeWindowId: string | null): Promise<{ view: ViewRecord; existing: boolean }>;
  viewClose(id: string): Promise<void>;
  viewLocate(q: { sessionId?: string; terminalId?: string }): Promise<ViewRecord | null>;
  attentionList(): Promise<AttentionItem[]>;
  /** Notification choices. A missing kind means on. Quiet hours are off until both hours are set. */
  notifyPrefs(): Promise<{
    enabled: boolean; sound: boolean; finished: boolean;
    approval: boolean; question: boolean; failure: boolean; limit: boolean; worker: boolean;
    quietStart: number | null; quietEnd: number | null;
  }>;
  projectList(): Promise<ProjectSummary[]>;
  /** IDX-390: adds a folder as a project (the host reuses an existing one for the same folder). */
  projectCreate(path: string): Promise<ProjectSummary | null>;
  /** IDX-114/159: whether Yantra's project list exists here (the Dock's "Add Projects from Yantra…"). */
  yantraFound(): Promise<boolean>;
  /** Live sessions' titles by id, every project (Dock rows). */
  sessionTitles(): Promise<Record<string, string>>;
  /** Ticket 385: labels of chats working or waiting on the user, for the quit guard. */
  /** `scheduled` (IDX-1885): also name chats that only hold a scheduled job. The quit and restart dialogs ask for it. */
  activeChatLabels(opts?: { scheduled?: boolean }): Promise<string[]>;
  /** IDX-1958: terminal and "!" commands a restart would end (`restart.preview`). */
  commandTitles(): Promise<string[]>;
  /** IDX-1958: titles of the app's own schedules due soon; `oneOff` = only the ones that run once. */
  dueScheduleTitles(opts?: { oneOff?: boolean }): Promise<string[]>;
  /** ticket 1863: of the tracked background jobs, how many a restart would cut (detached ones keep running). */
  cutJobCount(tracked: number): Promise<number>;
  /** IDX-422: ask the host to write the run-state snapshot (marks every working or waiting chat) just before quit / restart. */
  snapshotRunState(): Promise<number>;
  readonly hostDown: boolean;
  /** The session's oldest unresolved permission (notification Allow once), or null. */
  pendingPermission(sessionId: string): Promise<PendingPermission | null>;
  /** Answers exactly that permission with allow or deny; false when the host refuses. */
  allowOnce(sessionId: string, permissionId: string): Promise<boolean>;
  denyOnce(sessionId: string, permissionId: string): Promise<boolean>;
  /** Chats that are working right now. */
  workingCount(): Promise<number>;
  /** Chats put away for a while. A failure is an empty list. */
  snoozedIds(): Promise<string[]>;
  /** Queued workers and workers that already need you. A failure is an empty list. */
  waitingWorkers(): Promise<WaitingWorker[]>;
  /** Limits waiting to reset, and waiting workers, as banner rows. */
  inboxNotices(): Promise<InboxNotice[]>;
  onEvent(event: HostEvent, cb: () => void): () => void;
  /** Runs after every (re)connect, e.g. to hand a restarted host the secrets key again (IDX-34). */
  onConnected(cb: () => void): () => void;
  /** IDX-34: the host's secrets calls (provide/reset carry the provider token) and its `secrets.changed` event. */
  readonly secrets: SecretsHost;
  onSecretsChanged(cb: (s: SecretsStatus) => void): () => void;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** ticket 1356: who waits on the find prompt, read from a `phone.status` / `phone.changed` payload. */
export interface PhoneFindAsk { id: string; name: string; expiresAt: number }
export function toPhoneFindAsk(raw: unknown): PhoneFindAsk | null {
  const r = isObj(raw) ? raw['findRequest'] : undefined;
  if (!isObj(r) || typeof r['id'] !== 'string' || !r['id'] || typeof r['name'] !== 'string' || typeof r['expiresAt'] !== 'number') return null;
  return { id: r['id'], name: r['name'], expiresAt: r['expiresAt'] };
}
/** The running list's rows with only the fields the guard reads (a row of the wrong shape is skipped). */
function toRunFacts(items: unknown[]): Array<{ kind: RunItem['kind']; alive: RunItem['alive']; sessionId: string | null; startedBy: { chatName: string | null } }> {
  return items.flatMap((i) => {
    if (!isObj(i) || typeof i['kind'] !== 'string' || (i['alive'] !== 'proven' && i['alive'] !== 'record')) return [];
    const by = isObj(i['startedBy']) ? i['startedBy'] : {};
    return [{ kind: i['kind'] as RunItem['kind'], alive: i['alive'] as RunItem['alive'], sessionId: typeof i['sessionId'] === 'string' ? i['sessionId'] : null, startedBy: { chatName: typeof by['chatName'] === 'string' ? by['chatName'] : null } }];
  });
}
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isRect = (v: unknown): v is SavedWindow['bounds'] =>
  isObj(v) && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(v[k]));
const KINDS: ReadonlySet<string> = new Set(['permission', 'question', 'done', 'error']);

function listFrom(raw: unknown, key: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (isObj(raw) && Array.isArray(raw[key])) return raw[key] as unknown[];
  return [];
}

const VIEW_KINDS: ReadonlySet<string> = new Set(['session', 'terminal', 'diff', 'file', 'browser']);

export function toViewRecord(raw: unknown): ViewRecord | null {
  if (!isObj(raw)) return null;
  const { id, kind, projectId, ref, windowId, homeWindowId } = raw;
  if (typeof id !== 'string' || typeof kind !== 'string' || !VIEW_KINDS.has(kind) || typeof projectId !== 'string' || typeof windowId !== 'string' || !isObj(ref)) return null;
  const r: ViewRecord['ref'] = {};
  if (typeof ref['sessionId'] === 'string') r.sessionId = ref['sessionId'];
  if (typeof ref['terminalId'] === 'string') r.terminalId = ref['terminalId'];
  if (typeof ref['path'] === 'string') r.path = ref['path'];
  if (typeof ref['tabId'] === 'string') r.tabId = ref['tabId'];
  if (isObj(ref['launch'])) r.launch = ref['launch'];
  return { id, kind: kind as ViewKind, projectId, ref: r, windowId, homeWindowId: typeof homeWindowId === 'string' ? homeWindowId : null };
}

export function toSavedWindow(raw: unknown): SavedWindow | null {
  if (!isObj(raw)) return null;
  const { id, bounds, projectIds, activeProjectId, layout } = raw;
  if (typeof id !== 'string' || !isRect(bounds) || !isStringArray(projectIds)) return null;
  return {
    id,
    ...(raw['kind'] === 'view' ? { kind: 'view' as const } : {}),
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    projectIds: [...projectIds],
    activeProjectId: typeof activeProjectId === 'string' ? activeProjectId : null,
    layout: layout ?? null,
  };
}

/** Wire shape of protocol `Window` (layout must be an object). */
function toWire(w: SavedWindow): Record<string, unknown> {
  return {
    id: w.id,
    ...(w.kind === 'view' ? { kind: 'view' } : {}),
    bounds: { ...w.bounds },
    projectIds: [...w.projectIds],
    activeProjectId: w.activeProjectId,
    layout: isObj(w.layout) ? w.layout : {},
    ...(typeof w.seq === 'number' ? { seq: w.seq } : {}),
    ...(typeof w.rev === 'number' ? { rev: w.rev } : {}),
  };
}

function toAttention(raw: unknown): AttentionItem | null {
  if (!isObj(raw)) return null;
  const { sessionId, projectId, kind, since } = raw;
  if (typeof sessionId !== 'string' || typeof projectId !== 'string' || typeof kind !== 'string' || !KINDS.has(kind)) return null;
  if (typeof since !== 'string' && typeof since !== 'number') return null;
  // IDX-403: the item's own line (a failed background job), when the host gave one.
  const summary = typeof raw['summary'] === 'string' && raw['summary'].trim() !== '' ? raw['summary'] : undefined;
  return { sessionId, projectId, kind: kind as AttentionKind, since, ...(summary === undefined ? {} : { summary }) };
}

function toProject(raw: unknown): ProjectSummary | null {
  if (!isObj(raw)) return null;
  const { id, name, archived, path } = raw;
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  const p: ProjectSummary = { id, name, archived: archived === true };
  if (typeof path === 'string' && path !== '') p.path = path;
  const { kind, quick, pinned, pinRank, lastOpenedAt } = raw;
  if (kind === 'repo' || kind === 'sandbox') p.kind = kind;
  if (typeof quick === 'boolean') p.quick = quick;
  if (typeof pinned === 'boolean') p.pinned = pinned;
  if (typeof pinRank === 'number' && Number.isFinite(pinRank)) p.pinRank = pinRank;
  if (typeof lastOpenedAt === 'number' && Number.isFinite(lastOpenedAt)) p.lastOpenedAt = lastOpenedAt;
  return p;
}

const notNull = <T>(v: T | null): v is T => v !== null;

export class HostConnection implements HostApi {
  private client: RpcLike | null = null;
  private endpoint: HostEndpoint | null = null;
  private unsubs: Array<() => void> = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Map<HostEvent, Set<() => void>>();
  private readonly connectedListeners = new Set<() => void>();
  private readonly secretsListeners = new Set<(s: SecretsStatus) => void>();
  private readonly keepAwakeListeners = new Set<(w: KeepAwakeWork) => void>();
  private readonly disconnectListeners = new Set<() => void>();
  private readonly openChatListeners = new Set<(p: { projectId: string; sessionId?: string | undefined; requestId?: string | undefined }) => void>();
  private readonly browserDriveListeners = new Set<(req: BrowserDriveEvent) => void>();
  private readonly phoneFindListeners = new Set<(r: PhoneFindAsk | null) => void>();
  private readonly finishedListeners = new Set<(n: { sessionId: string; projectId: string; body: string }) => void>();
  private readonly scheduleListeners = new Set<(n: { projectId: string; sessionId: string | null; title: string; body: string }) => void>();
  readonly secrets: SecretsHost = {
    status: async () => SecretsStatus.parse(await this.call('secrets.status', {})),
    provide: async (p) => SecretsStatus.parse(await this.call('secrets.provide', p)),
    reset: async (providerToken) => SecretsStatus.parse(await this.call('secrets.reset', { providerToken })),
  };

  constructor(private readonly factory: ClientFactory, private readonly reconnectDelayMs: number) {}

  connect(endpoint: HostEndpoint): void {
    this.close();
    this.endpoint = { ...endpoint };
    const client = this.factory(endpoint);
    this.client = client;
    this.unsubs = HOST_EVENTS.map((ev) => client.on(ev, () => this.fire(ev)));
    this.unsubs.push(client.on('secrets.changed', (raw) => {
      const parsed = SecretsStatus.safeParse(raw);
      if (!parsed.success) return;
      for (const cb of this.secretsListeners) {
        try { cb(parsed.data); } catch { /* a listener must not break the others */ }
      }
    }));
    if (this.labListeners.length > 0) {
      this.unsubs.push(client.on('labs.changed', (raw) => { this.noteLabs(raw); }));
      void this.call('labs.get', {}).then((raw) => { this.noteLabs(raw); }, () => { /* the last value seen stands */ });
    }
    if (this.settingListeners.length > 0) {
      this.unsubs.push(client.on('settings.changed', (raw) => { if (isObj(raw)) this.noteSettings(raw['settings']); }));
      void this.call('settings.get', {}).then((raw) => { this.noteSettings(raw); }, () => { /* the last value seen stands */ });
    }
    // IDX-699: the host's keep-awake answer (what work runs, and the choice).
    this.unsubs.push(client.on('power.keepAwake', (raw) => {
      const parsed = KeepAwakeWorkSchema.safeParse(raw);
      if (!parsed.success) return;
      for (const cb of this.keepAwakeListeners) {
        try { cb(parsed.data); } catch { /* a listener must not break the others */ }
      }
    }));
    // IDX-932: a CLI asked (through the CLI server) to show a chat or project; main opens it like a notification click.
    this.unsubs.push(client.on('ui.openChat', (raw) => {
      const p = raw as { projectId?: unknown; sessionId?: unknown; requestId?: unknown };
      if (typeof p.projectId !== 'string') return;
      const out = { projectId: p.projectId, ...(typeof p.sessionId === 'string' ? { sessionId: p.sessionId } : {}), ...(typeof p.requestId === 'string' ? { requestId: p.requestId } : {}) };
      for (const cb of this.openChatListeners) {
        try { cb(out); } catch { /* a listener must not break the others */ }
      }
    }));
    // ticket 1356: a phone on this Wi-Fi waiting for the owner's click (main posts the one system notification for it).
    this.unsubs.push(client.on('phone.changed', (raw) => {
      const r = toPhoneFindAsk(raw);
      for (const cb of this.phoneFindListeners) {
        try { cb(r); } catch { /* a listener must not break the others */ }
      }
    }));
    // IDX-1883: the host's one "finished" notice per message the person sent.
    this.unsubs.push(client.on('chat.finished', (raw) => {
      const n = raw as { sessionId?: unknown; projectId?: unknown; body?: unknown };
      if (typeof n.sessionId !== 'string' || typeof n.projectId !== 'string' || typeof n.body !== 'string') return;
      for (const cb of this.finishedListeners) {
        try { cb({ sessionId: n.sessionId, projectId: n.projectId, body: n.body }); } catch { /* a listener must not break the others */ }
      }
    }));
    // Ticket 1916: a scheduled run that did not end well.
    this.unsubs.push(client.on('schedules.notice', (raw) => {
      const n = raw as { projectId?: unknown; sessionId?: unknown; title?: unknown; body?: unknown };
      if (typeof n.projectId !== 'string' || typeof n.title !== 'string' || typeof n.body !== 'string') return;
      for (const cb of this.scheduleListeners) {
        try { cb({ projectId: n.projectId, sessionId: typeof n.sessionId === 'string' ? n.sessionId : null, title: n.title, body: n.body }); } catch { /* a listener must not break the others */ }
      }
    }));
    this.unsubs.push(client.on('browser.drive', (raw) => {
      const parsed = BrowserDriveEvent.safeParse(raw);
      if (!parsed.success) return;
      for (const cb of this.browserDriveListeners) {
        try { cb(parsed.data); } catch { /* a listener must not break the others */ }
      }
    }));
    client.onClose(() => this.onClientClosed(client));
    for (const ev of HOST_EVENTS) this.fire(ev); // consumers resync after (re)connect
    for (const cb of this.connectedListeners) {
      try { cb(); } catch { /* a listener must not break the others */ }
    }
  }

  onConnected(cb: () => void): () => void {
    this.connectedListeners.add(cb);
    return () => { this.connectedListeners.delete(cb); };
  }

  /** IDX-932: show this chat (or project) on the Mac, asked by a CLI through the CLI server. */
  onOpenChat(cb: (p: { projectId: string; sessionId?: string | undefined; requestId?: string | undefined }) => void): () => void {
    this.openChatListeners.add(cb);
    return () => { this.openChatListeners.delete(cb); };
  }

  /** Ticket 1916 */
  onScheduleNotice(cb: (n: { projectId: string; sessionId: string | null; title: string; body: string }) => void): () => void {
    this.scheduleListeners.add(cb);
    return () => { this.scheduleListeners.delete(cb); };
  }

  /** IDX-1883 */
  onChatFinished(cb: (n: { sessionId: string; projectId: string; body: string }) => void): () => void {
    this.finishedListeners.add(cb);
    return () => { this.finishedListeners.delete(cb); };
  }

  /** ticket 1356: the pending find request on every `phone.changed` (null = none waits). */
  onPhoneFind(cb: (r: PhoneFindAsk | null) => void): () => void {
    this.phoneFindListeners.add(cb);
    return () => { this.phoneFindListeners.delete(cb); };
  }

  /** ticket 1356: the pending find request now (after a reconnect); null when none waits or the host cannot say. */
  async phoneFindNow(): Promise<PhoneFindAsk | null> {
    return toPhoneFindAsk(await this.call('phone.status', {}));
  }

  onBrowserDrive(cb: (req: BrowserDriveEvent) => void): () => void {
    this.browserDriveListeners.add(cb);
    return () => { this.browserDriveListeners.delete(cb); };
  }

  /** ticket 1879 */
  async openChatResult(p: { requestId: string; outcome: 'opened' | 'noticed' }): Promise<void> {
    await this.call('ui.openChatResult', p);
  }

  async browserDriveResult(p: BrowserDriveResult): Promise<void> {
    await this.call('browser.driveResult', p);
  }

  /** IDX-699: the host's keep-awake answer, on every change and every few seconds while work runs. */
  onKeepAwake(cb: (w: KeepAwakeWork) => void): () => void {
    this.keepAwakeListeners.add(cb);
    return () => { this.keepAwakeListeners.delete(cb); };
  }

  /** IDX-732: desktop main's presence sample for the time ledger (idle time, lock, sleep, an IDX window in front). */
  async timePresence(p: { idleMs: number; locked: boolean; asleep: boolean; appFocused: boolean }): Promise<void> {
    await this.call('time.presence', p);
  }

  /** IDX-732 P5: a release or update step for the Diagnostics history (the host stamps the time). */
  async releaseEvent(p: { kind: 'started' | 'found' | 'ready' | 'restart' | 'failed'; version: string; detail?: string }): Promise<void> {
    await this.call('release.event', p);
  }

  /** IDX-699: asks the host once (after connecting). */
  async keepAwakeNow(): Promise<KeepAwakeWork | null> {
    const parsed = KeepAwakeWorkSchema.safeParse(await this.call('power.keepAwake', {}));
    return parsed.success ? parsed.data : null;
  }

  /** IDX-699: the host socket closed without us closing it (the host died or dropped us). */
  onDisconnected(cb: () => void): () => void {
    this.disconnectListeners.add(cb);
    return () => { this.disconnectListeners.delete(cb); };
  }

  /** IDX-1838: one Labs switch as the host holds it, now and on every change. Not called for a host that does not know the switch. */
  onLab(id: string, cb: (on: boolean) => void): void {
    this.labListeners.push((raw) => {
      const rows = isObj(raw) && Array.isArray(raw['features']) ? (raw['features'] as unknown[]) : [];
      const row = rows.find((r) => isObj(r) && r['id'] === id);
      if (isObj(row) && typeof row['state'] === 'string') cb(row['state'] !== 'off');
    });
  }
  /** ticket 1908: one host setting as stored (undefined = never set), now and on every change. */
  onSetting(key: string, cb: (value: unknown) => void): void { this.settingListeners.push((s) => { cb(s[key]); }); }
  private readonly settingListeners: ((settings: Record<string, unknown>) => void)[] = [];
  private noteSettings(raw: unknown): void {
    if (!isObj(raw)) return;
    for (const cb of this.settingListeners) { try { cb(raw); } catch { /* a listener must not break the others */ } }
  }
  private readonly labListeners: ((raw: unknown) => void)[] = [];
  private noteLabs(raw: unknown): void {
    for (const cb of this.labListeners) { try { cb(raw); } catch { /* a listener must not break the others */ } }
  }

  onSecretsChanged(cb: (s: SecretsStatus) => void): () => void {
    this.secretsListeners.add(cb);
    return () => { this.secretsListeners.delete(cb); };
  }

  close(): void {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    for (const u of this.unsubs) u();
    this.unsubs = [];
    const client = this.client;
    this.client = null; // cleared first so onClientClosed ignores our own close
    this.endpoint = null;
    client?.close();
  }

  onEvent(event: HostEvent, cb: () => void): () => void {
    const set = this.listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    this.listeners.set(event, set);
    return () => { set.delete(cb); };
  }

  async windowList(): Promise<SavedWindow[]> {
    return listFrom(await this.call('window.list', {}), 'windows').map(toSavedWindow).filter(notNull);
  }
  async windowRegister(w: SavedWindow): Promise<void> {
    await this.call('window.register', toWire(w));
  }
  async windowSaveLayout(w: SavedWindow): Promise<void> {
    await this.call('window.saveLayout', toWire(w));
  }
  async windowUnregister(id: string): Promise<void> {
    await this.call('window.unregister', { id });
  }
  async viewList(): Promise<ViewRecord[]> {
    return listFrom(await this.call('view.list', {}), 'views').map(toViewRecord).filter(notNull);
  }
  async viewOpen(spec: ViewSpec, windowId: string, homeWindowId: string | null): Promise<{ view: ViewRecord; existing: boolean }> {
    const r = await this.call('view.open', { spec, windowId, homeWindowId });
    const view = isObj(r) ? toViewRecord(r['view']) : null;
    if (!view || !isObj(r)) throw new Error('view.open: bad result');
    return { view, existing: r['existing'] === true };
  }
  async viewClose(id: string): Promise<void> {
    await this.call('view.close', { id });
  }
  async viewLocate(q: { sessionId?: string; terminalId?: string }): Promise<ViewRecord | null> {
    return toViewRecord(await this.call('view.locate', q));
  }
  async attentionList(): Promise<AttentionItem[]> {
    return listFrom(await this.call('attention.list', {}), 'items').map(toAttention).filter(notNull);
  }
  async notifyPrefs(): Promise<{ enabled: boolean; sound: boolean; finished: boolean; approval: boolean; question: boolean; failure: boolean; limit: boolean; worker: boolean; quietStart: number | null; quietEnd: number | null }> {
    const r = await this.call('settings.get', {});
    const on = (key: string): boolean => !isObj(r) || r[key] !== false;
    const hour = (key: string): number | null => (isObj(r) && typeof r[key] === 'number' ? r[key] as number : null);
    return {
      enabled: on('notifyAttention'), sound: on('notifySound'), finished: on('notifyFinished'),
      approval: on('notifyKindApproval'), question: on('notifyKindQuestion'), failure: on('notifyKindFailure'), limit: on('notifyKindLimit'), worker: on('notifyKindWorker'),
      quietStart: hour('notifyQuietStart'), quietEnd: hour('notifyQuietEnd'),
    };
  }
  async projectList(): Promise<ProjectSummary[]> {
    return listFrom(await this.call('project.list', {}), 'projects').map(toProject).filter(notNull);
  }

  async projectCreate(path: string): Promise<ProjectSummary | null> {
    return toProject(await this.call('project.create', { path }));
  }

  async yantraFound(): Promise<boolean> {
    const r = await this.call('yantra.detect', {});
    return isObj(r) && r['found'] === true;
  }

  async sessionTitles(): Promise<Record<string, string>> {
    const rows = listFrom(await this.call('session.list', {}), 'sessions');
    return Object.fromEntries(rows.flatMap((r) => (isObj(r) && typeof r['id'] === 'string' && typeof r['title'] === 'string' ? [[r['id'], r['title']]] : [])));
  }
  /**
   * ticket 385: every chat a quit or restart would cut off, one label each: mid-turn ("working"), paused on you ("needs_you"), or (IDX-1644) idle
   * with helpers or background jobs still running. The quit guard and the updater both ask this one answer. A failed or empty-shaped answer from the
   * host's running list throws, so the callers read it as "could not check", never as "nothing is running". A Run watch that is switched Off adds nothing.
   */
  async dueScheduleTitles(opts: { oneOff?: boolean } = {}): Promise<string[]> {
    const answer = await this.call('schedules.list', {});
    if (!isObj(answer) || !Array.isArray(answer['items'])) throw new Error('schedules.list gave no list');
    const items = answer['items'] as ScheduleItem[];
    return dueSchedules(items, Date.now()).filter((i) => opts.oneOff !== true || i.cadence.kind === 'once').map((i) => scheduleTitle(i.prompt));
  }
  async commandTitles(): Promise<string[]> {
    const r = await this.call('restart.preview', {});
    if (!isObj(r) || !Array.isArray(r['commands'])) throw new Error('restart.preview gave no list');
    return r['commands'].flatMap((c) => (isObj(c) && typeof c['command'] === 'string' ? [c['command']] : []));
  }
  async activeChatLabels(opts: { scheduled?: boolean } = {}): Promise<string[]> {
    const rows = listFrom(await this.call('session.list', {}), 'sessions');
    const run = await this.call('running.list', {});
    if (!isObj(run) || !Array.isArray(run['items'])) throw new Error('running.list gave no list');
    const labels: string[] = [];
    const listed = new Set<string>();
    const titles = new Map<string, string>();
    for (const r of rows) {
      if (!isObj(r) || r['archived'] === true) continue;
      const title = typeof r['title'] === 'string' && r['title'] ? r['title'] : DEFAULT_SESSION_TITLE;
      if (typeof r['id'] === 'string') titles.set(r['id'], title);
      const state = r['status'] === 'working' ? QUIT_GUARD.stateWorking : r['status'] === 'needs_you' ? QUIT_GUARD.stateWaiting : null;
      if (state === null) continue;
      if (typeof r['id'] === 'string') listed.add(r['id']);
      labels.push(`${title} (${state})`);
    }
    if (run['enabled'] !== false) {
      for (const c of restartCuts(toRunFacts(run['items']))) {
        if (c.sessionId !== null && listed.has(c.sessionId)) continue;
        const title = (c.sessionId !== null ? titles.get(c.sessionId) : undefined) ?? c.chatName ?? DEFAULT_SESSION_TITLE;
        labels.push(`${title} (${QUIT_GUARD.stateHelpers(c.helpers, c.jobs)})`);
        if (c.sessionId !== null) listed.add(c.sessionId);
      }
    }
    // IDX-1885: a chat that only waits for a scheduled job loses it too (the job runs inside the agent a quit stops).
    if (opts.scheduled === true) {
      const answer = await this.call('schedule.list', {});
      if (!isObj(answer) || !Array.isArray(answer['items'])) throw new Error('schedule.list gave no list');
      for (const i of answer['items']) {
        if (!isObj(i) || typeof i['sessionId'] !== 'string' || listed.has(i['sessionId'])) continue;
        listed.add(i['sessionId']);
        labels.push(`${titles.get(i['sessionId']) ?? DEFAULT_SESSION_TITLE} (${QUIT_GUARD.stateScheduled})`);
      }
    }
    return labels;
  }
  async cutJobCount(tracked: number): Promise<number> {
    try {
      const r = await this.call('running.list', {});
      const items = isObj(r) && Array.isArray(r['items']) ? (r['items'] as unknown[]) : [];
      return jobsARestartCuts(tracked, items.flatMap((i) => (isObj(i) && typeof i['id'] === 'string' && typeof i['kind'] === 'string' ? [{ id: i['id'], kind: i['kind'] }] : [])));
    } catch { return tracked; } // cannot say: every tracked job counts
  }
  /** IDX-1604: detached jobs and agents a quit or restart will NOT stop, one label each. Empty when the host cannot say (never blocks a quit). */
  async keepsRunningLabels(): Promise<string[]> {
    try {
      const r = await this.call('running.list', {});
      const items = isObj(r) && Array.isArray(r['items']) ? (r['items'] as unknown[]) : [];
      return keepsRunningLabels(items.flatMap((i) => (isObj(i) && typeof i['kind'] === 'string' && typeof i['name'] === 'string' && (i['alive'] === 'proven' || i['alive'] === 'record')
        ? [{ kind: i['kind'] as RunItem['kind'], name: i['name'], alive: i['alive'] as RunItem['alive'], project: typeof i['project'] === 'string' ? i['project'] : null }] : [])));
    } catch { return []; }
  }
  async snapshotRunState(): Promise<number> {
    const r = await this.call('runstate.snapshot', {});
    return isObj(r) && typeof r['marked'] === 'number' ? r['marked'] : 0;
  }
  /**
   * True only when nothing is connected and nothing is about to be. A dropped socket keeps its endpoint and arms
   * `reconnectTimer` (the host process may still be running chats). Ticket 385: that is "could not check", not "nothing running".
   * `close()` clears the endpoint and the timer, so a real shutdown still reports down.
   */
  get hostDown(): boolean { return this.client === null && this.endpoint === null && this.reconnectTimer === null; }
  async pendingPermission(sessionId: string): Promise<PendingPermission | null> {
    const r = await this.call('session.messages', { id: sessionId, limit: 1 });
    const first = isObj(r) && Array.isArray(r['pendingPermissions']) ? (r['pendingPermissions'] as unknown[])[0] : undefined;
    if (!isObj(first) || typeof first['id'] !== 'string' || typeof first['tool'] !== 'string') return null;
    return { id: first['id'], tool: first['tool'], input: first['input'] };
  }
  async allowOnce(sessionId: string, permissionId: string): Promise<boolean> {
    return this.answerPermission(sessionId, permissionId, 'allow');
  }
  async denyOnce(sessionId: string, permissionId: string): Promise<boolean> {
    return this.answerPermission(sessionId, permissionId, 'deny');
  }
  private async answerPermission(sessionId: string, permissionId: string, decision: 'allow' | 'deny'): Promise<boolean> {
    try {
      await this.call('session.answerPermission', { id: sessionId, permissionId, decision });
      return true;
    } catch {
      return false;
    }
  }
  async workingCount(): Promise<number> {
    const rows = listFrom(await this.call('session.list', {}), 'sessions');
    return rows.filter((r) => isObj(r) && r['archived'] !== true && r['status'] === 'working').length;
  }
  async snoozedIds(): Promise<string[]> {
    try {
      return listFrom(await this.call('snooze.list', {}), 'items').flatMap((r) => (isObj(r) && typeof r['sessionId'] === 'string' ? [r['sessionId']] : []));
    } catch {
      return [];
    }
  }
  async waitingWorkers(): Promise<WaitingWorker[]> {
    try {
      return listFrom(await this.call('orchestration.waiting', {}), 'rows').flatMap((r): WaitingWorker[] => {
        if (!isObj(r) || typeof r['childId'] !== 'string' || typeof r['mainId'] !== 'string' || typeof r['projectId'] !== 'string' || typeof r['task'] !== 'string') return [];
        if (r['state'] !== 'queued' && r['state'] !== 'needs_you') return [];
        const createdAt = typeof r['createdAt'] === 'number' ? r['createdAt'] : 0;
        return [{ childId: r['childId'], mainId: r['mainId'], ...(typeof r['sessionId'] === 'string' ? { sessionId: r['sessionId'] } : {}), projectId: r['projectId'], task: r['task'], state: r['state'], createdAt }];
      });
    } catch {
      return [];
    }
  }
  async inboxNotices(): Promise<InboxNotice[]> {
    const out: InboxNotice[] = [];
    try {
      for (const r of listFrom(await this.call('limitResume.list', {}), 'items')) {
        if (!isObj(r) || r['state'] !== 'waiting' || typeof r['sessionId'] !== 'string') continue;
        out.push({ id: `limit:${r['sessionId']}`, projectId: typeof r['projectId'] === 'string' ? r['projectId'] : '', sessionId: r['sessionId'], kind: 'limit', title: ATTENTION_INBOX.copy.limit, body: ATTENTION_INBOX.copy.limit });
      }
    } catch { /* a missing method is an empty list */ }
    for (const w of await this.waitingWorkers()) {
      out.push({
        id: `worker:${w.childId}`, projectId: w.projectId, sessionId: w.sessionId ?? w.mainId, kind: 'worker',
        title: w.state === 'queued' ? ATTENTION_INBOX.copy.workerQueued : ATTENTION_INBOX.copy.workerNeeds, body: w.task,
      });
    }
    return out;
  }

  private onClientClosed(client: RpcLike): void {
    if (this.client !== client || this.endpoint === null) return; // replaced or closed on purpose
    const endpoint = this.endpoint;
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.client = null;
    for (const cb of this.disconnectListeners) {
      try { cb(); } catch { /* a listener must not break the others */ }
    }
    // The supervisor handles a dead host (new endpoint → connect()); this covers a dropped socket.
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(endpoint); }, this.reconnectDelayMs);
  }

  /**
   * IDX-49: after the Mac wakes, check this socket with one ping. A socket that no longer answers is replaced with a
   * fresh one to the same host (quietly: no host restart, running chats untouched). Resolves true when the old socket
   * was fine. A dropped socket already reconnects on its own (onClientClosed); this catches one that stayed open but dead.
   */
  async revalidate(timeoutMs: number): Promise<boolean> {
    const client = this.client;
    const endpoint = this.endpoint;
    if (!client || !endpoint) return true; // closed on purpose, or already reconnecting
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        client.call('host.ping', {}),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('ping timeout')), timeoutMs); }),
      ]);
      return true;
    } catch {
      if (this.client !== client) return false; // replaced meanwhile
      this.connect(endpoint);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** IDX-67: a raw host call (the diagnostics bundle); throws when the host is not connected. */
  request(method: MethodName, params: unknown): Promise<unknown> {
    return this.call(method, params);
  }

  private async call(method: MethodName, params: unknown): Promise<unknown> {
    if (!this.client) throw new Error(`host not connected (${method})`);
    const id = this.nextCall++;
    this.inFlight.set(id, { method, at: Date.now() });
    try { return await this.client.call(method, params); } finally { this.inFlight.delete(id); }
  }

  private nextCall = 1;
  /** IDX-1601: calls this process sent to the host and is still waiting on. */
  private readonly inFlight = new Map<number, { method: string; at: number }>();

  /** IDX-1601: the calls this process is waiting on, oldest first, names and ages only ("project.list 14.2 s"); '' when none. Logged when the host is killed. */
  inFlightText(now: number = Date.now()): string {
    return [...this.inFlight.values()].sort((a, b) => a.at - b.at).slice(0, 6).map((c) => `${c.method} ${((now - c.at) / 1000).toFixed(1)} s`).join(', ');
  }

  private fire(event: HostEvent): void {
    for (const cb of this.listeners.get(event) ?? []) {
      try { cb(); } catch { /* a listener must not break the others */ }
    }
  }
}

export async function pingHost(endpoint: HostEndpoint, timeoutMs: number, factory: ClientFactory): Promise<boolean> {
  let client: RpcLike | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    client = factory(endpoint);
    await Promise.race([
      client.call('host.ping', {}),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('ping timeout')), timeoutMs); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    client?.close();
  }
}
