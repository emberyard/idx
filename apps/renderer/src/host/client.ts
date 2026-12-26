import { paneOfTab } from '../panes/filesViews';
import { PERF, RENDERER } from '#config';
import type {
  EventMap, FileContent, FileNode, HostClient, PanelLayout, PanelTab, RendererLayout, RewindMode, RpcMap, SessionEvent, TerminalLaunch, Window, WireWindow,
} from './rpc';
import { navFromSaved } from '../store/nav';
import { historyFromSaved } from '../store/chatHistory';
import { createRpcClient, RpcErrorCode, type RpcClient, type WebSocketLike } from '@idx/protocol/rpc';

/** ticket 1834: the call failed because the host socket was down (a restart), not because the host refused it. */
export const isConnectionClosed = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.Closed;

/** ticket 1915: no answer in time. The request may well have arrived. */
export const isTimedOut = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.Timeout;

/** ticket 1899: ... and the request never left this window, so asking again cannot do it twice. */
export const isUnsent = (e: unknown): boolean => isConnectionClosed(e) && (e as { data?: { unsent?: unknown } | null }).data?.unsent === true;

/** ticket 46: the host found no usable `claude` CLI (start, quick start or send). The UI offers install / set path. */
export const isClaudeNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.ClaudeNotFound;

/** Gemini parity: the host found no usable `gemini` CLI (start, quick start or send of a Gemini session). `data` is a GeminiCheck. */
export const isGeminiNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.GeminiNotFound;

/** Which CLI a "not found" failure is about, if it is one. */
/** ticket 458: the host found no usable `grok` CLI. `data` is a GrokCheck. */
export const isGrokNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.GrokNotFound;

/** ticket 475: the host found no usable `cursor-agent`. `data` is a CursorCheck. Same inline notice as the other CLIs, never only a toast. */
export const isCursorNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.CursorNotFound;

/** The host found no usable `kimi`. `data` is a KimiCheck. */
export const isKimiNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.KimiNotFound;

/** The host found no usable `opencode`. `data` is an OpenCodeCheck. */
export const isOpenCodeNotFound = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.OpenCodeNotFound;

export const cliNotFound = (e: unknown): 'claude' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | null =>
  isClaudeNotFound(e) ? 'claude' : isGeminiNotFound(e) ? 'gemini' : isGrokNotFound(e) ? 'grok' : isCursorNotFound(e) ? 'cursor' : isKimiNotFound(e) ? 'kimi' : isOpenCodeNotFound(e) ? 'opencode' : null;

/** The specific reason behind a ClaudeNotFound / GeminiNotFound (a skipped Settings path, a binary that is not Claude Code), if any. */
export function claudeNotFoundDetail(e: unknown): string | undefined {
  const data = (e as { data?: { error?: unknown; ignoredPath?: unknown; path?: unknown } } | null)?.data;
  const parts: string[] = [];
  if (typeof data?.ignoredPath === 'string') parts.push(`${data.ignoredPath} is set as the path but is not an executable, so it was skipped.`);
  if (typeof data?.error === 'string' && typeof data.path === 'string') parts.push(data.error);
  return parts.length > 0 ? parts.join(' ') : undefined;
}
import { drawerHeightFromSaved, sizesFromSaved } from '../shell/layout';

/**
 * The protocol client as this adapter drives it: method/event names are strings here because the
 * renderer's `RpcMap` names are translated (see `T`). A's `createRpcClient` validates every result
 * and event against its zod maps.
 */
export interface RawRpcClient {
  readonly ready: Promise<void>;
  call(method: string, params: unknown, options?: { timeoutMs?: number }): Promise<unknown>;
  on(event: string, handler: (payload: unknown) => void): () => void;
  onClose(handler: () => void): () => void;
  close(): void;
}
export type { WebSocketLike };

/**
 * The only file that knows the protocol client's shape and the wire param/result shapes.
 * Everything renderer-side speaks `RpcMap` / `EventMap`; this adapter translates.
 */

// ---------- layout ----------
export function layoutToWire(l: RendererLayout): PanelLayout {
  return {
    sidebarCollapsed: !l.sidebarOpen, rightPanel: l.rightPanel.open ? l.rightPanel.tab : null, rightPanelTab: l.rightPanel.tab,
    ...(l.sizes ? { sidebarWidth: l.sizes.sidebar, composerMaxHeight: l.sizes.composer } : {}),
    ...(l.sizes?.panel != null ? { rightPanelWidth: l.sizes.panel } : {}),
    ...(l.pinnedChats ? { pinnedChats: [...l.pinnedChats] } : {}),
    ...(l.drawer ? { drawerOpen: l.drawer.open, drawerHeight: l.drawer.height } : {}),
    ...(l.activeSessionByProject ? { activeSessionByProject: { ...l.activeSessionByProject } } : {}),
    ...(l.chatColumns ? { chatColumns: l.chatColumns } : {}),
    ...(l.terminals ? { terminalTabs: Object.fromEntries(Object.entries(l.terminals).map(([pid, tabs]) => [pid, tabs.map((t) => ({ id: t.id, ...(t.launch ? { launch: t.launch } : {}), ...(t.inChat ? { inChat: true } : {}) }))])) } : {}),
    ...(l.drawerTerminals ? { drawerTerminals: { ...l.drawerTerminals } } : {}),
    ...(l.emptyHome ? { emptyHome: true } : {}),
    ...(l.otherView ? { otherView: true } : {}),
    ...(l.nav ? { nav: { ...l.nav, expanded: [...l.nav.expanded] } } : {}),
    ...(l.chatHistory ? { chatHistory: l.chatHistory } : {}),
    ...(l.dedicatedProjectId ? { dedicatedProjectId: l.dedicatedProjectId } : {}),
    ...(l.windowRole === 'main' || l.windowRole === 'detached' ? { windowRole: l.windowRole } : {}),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A saved launch the renderer can show and the host can re-plan; anything else is dropped (never guessed at). */
function launchFromWire(v: unknown): TerminalLaunch | undefined {
  if (!isRecord(v)) return undefined;
  if (v.type === 'claude-handoff' && typeof v.sessionId === 'string') return { type: 'claude-handoff', sessionId: v.sessionId, remoteControl: v.remoteControl === true };
  if (v.type === 'command' && typeof v.file === 'string' && Array.isArray(v.args) && v.args.every((a) => typeof a === 'string')) {
    return { type: 'command', file: v.file, args: v.args as string[] };
  }
  if (v.type === 'account-login' && typeof v.accountId === 'string' && v.accountId !== '') {
    return { type: 'account-login', accountId: v.accountId, ...(v.logout === true ? { logout: true } : {}) };
  }
  return undefined;
}
/** ticket 69: saved terminal tabs, validated (a hand-edited or older record never breaks the window). */
export function terminalsFromWire(v: unknown): Record<string, Array<{ id: string; launch?: TerminalLaunch; inChat?: true }>> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, Array<{ id: string; launch?: TerminalLaunch; inChat?: true }>> = {};
  for (const [pid, tabs] of Object.entries(v)) {
    if (!Array.isArray(tabs)) continue;
    const ok = tabs.flatMap((t) => {
      if (!isRecord(t) || typeof t.id !== 'string' || t.id === '') return [];
      const launch = launchFromWire(t.launch);
      // ticket 115: a chat's own terminal stays in the chat column after a relaunch.
      return [{ id: t.id, ...(launch ? { launch } : {}), ...(t.inChat === true && launch?.type === 'claude-handoff' ? { inChat: true as const } : {}) }];
    });
    if (ok.length > 0) out[pid] = ok;
  }
  return out;
}
function drawerTerminalsFromWire(v: unknown): Record<string, string> | undefined {
  if (!isRecord(v)) return undefined;
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
}
export function layoutFromWire(w: PanelLayout | undefined): RendererLayout {
  const tab: PanelTab = paneOfTab(w?.rightPanel ?? w?.rightPanelTab ?? 'files'); // ticket 1930: an old Changes, Reports or Opened tab is Files now
  const pinned = Array.isArray(w?.pinnedChats) ? w.pinnedChats.filter((x): x is string => typeof x === 'string') : undefined;
  const fresh = !w || Object.keys(w).every((k) => k === 'dedicatedProjectId' || k === 'activeSessionByProject' || k === 'windowRole' || k === 'displayId' || k === 'displayOriginX' || k === 'displayOriginY');
  return {
    sidebarOpen: !(w?.sidebarCollapsed ?? false), rightPanel: { open: w?.rightPanel != null, tab }, sizes: sizesFromSaved(w ?? {}),
    ...(pinned ? { pinnedChats: pinned } : {}),
    drawer: { open: w?.drawerOpen === true, height: drawerHeightFromSaved(w?.drawerHeight) },
    ...(w?.activeSessionByProject ? { activeSessionByProject: { ...w.activeSessionByProject } } : {}),
    ...(w?.chatColumns ? { chatColumns: w.chatColumns as NonNullable<RendererLayout['chatColumns']> } : {}),
    ...(w?.emptyHome === true ? { emptyHome: true as const } : {}),
    ...(w?.nav && typeof w.nav === 'object' ? { nav: navFromSaved(w.nav) } : {}),
    ...(w?.chatHistory !== undefined ? { chatHistory: historyFromSaved(w.chatHistory) } : {}),
    ...(w?.terminalTabs !== undefined ? { terminals: terminalsFromWire(w.terminalTabs) ?? {} } : {}),
    ...(w?.drawerTerminals !== undefined ? { drawerTerminals: drawerTerminalsFromWire(w.drawerTerminals) ?? {} } : {}),
    ...(typeof w?.dedicatedProjectId === 'string' ? { dedicatedProjectId: w.dedicatedProjectId } : {}),
    ...(w?.windowRole === 'main' || w?.windowRole === 'detached' ? { windowRole: w.windowRole } : {}),
    // ticket 76: main writes the role (and the chat to show) into a window it just made; that is still a fresh window.
    ...(fresh ? { fresh: true as const } : {}),
  };
}
const windowFromWire = (w: WireWindow): Window => ({ ...w, layout: layoutFromWire(w.layout) });

// ---------- files ----------
const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', pdf: 'application/pdf',
};
export const mimeFromPath = (path: string): string =>
  MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

interface WireFile { path: string; size: number; kind: 'text' | 'binary' | 'too_large'; encoding?: 'utf8' | 'base64'; content?: string; shownBytes?: number }
function fileFromWire(f: WireFile): FileContent {
  if (f.kind === 'too_large') return { kind: 'too_large', size: f.size };
  if (f.kind === 'text' && f.encoding !== 'base64') return { kind: 'text', text: f.content ?? '', ...(f.shownBytes !== undefined ? { partial: { shown: f.shownBytes, total: f.size } } : {}) };
  return { kind: 'binary', mime: mimeFromPath(f.path), size: f.size };
}

// ---------- method translation ----------
type Translator = { method?: string; params?: (p: never) => unknown; result?: (r: never) => unknown };
const ok = () => undefined;
const T: Partial<Record<keyof RpcMap, Translator>> = {
  'project.open': { params: (p: { projectId: string }) => ({ id: p.projectId }) },
  'project.archive': { params: (p: { projectId: string }) => ({ id: p.projectId }) },
  'project.unarchive': { params: (p: { projectId: string }) => ({ id: p.projectId }) },
  'project.delete': { params: (p: { projectId: string }) => ({ id: p.projectId }), result: ok },
  'profile.setEnv': { params: (p: { profileId: string; name: string; value: string | null }) => ({ id: p.profileId, name: p.name, value: p.value }) },
  'account.delete': { result: ok },
  'session.setAccount': { params: (p: RpcMap['session.setAccount']['params']) => ({ id: p.sessionId, profileId: p.profileId, ...(p.meteredConsent ? { meteredConsent: true } : {}) }) },
  'project.rename': { params: (p: { projectId: string; name: string }) => ({ id: p.projectId, name: p.name }) },
  'project.setPinned': { params: (p: { projectId: string; pinned: boolean }) => ({ id: p.projectId, pinned: p.pinned }) },
  'project.promote': { params: (p: { projectId: string; destDir: string }) => ({ id: p.projectId, destDir: p.destDir }) },
  'session.messages': {
    params: (p: RpcMap['session.messages']['params']) => ({
      id: p.sessionId,
      ...(p.beforeTs === undefined ? {} : { beforeTs: p.beforeTs }),
      ...(p.beforeId === undefined ? {} : { beforeId: p.beforeId }),
      ...(p.limit === undefined ? {} : { limit: p.limit }),
    }),
  },
  'session.send': {
    params: (p: RpcMap['session.send']['params']) => {
      const images = p.attachments.filter((a) => a.kind === 'image').map((a) => a.path);
      const files = p.attachments.filter((a) => a.kind === 'file').map((a) => a.path);
      // Non-image files are referenced by path in the prompt (the CLI reads them with its own tools).
      // One path per line so a name with spaces stays one file (the chat already reads mentions that way).
      // Strip CR/LF and encode `@` so a path cannot split into a second mention.
      const mention = (f: string) => `@${f.replace(/[\r\n]/g, '').replace(/@/g, '%40')}`;
      const text = files.length ? `${p.text}\n\n${files.map(mention).join('\n')}` : p.text;
      return { id: p.sessionId, input: { text, ...(images.length ? { images } : {}), ...(p.delivery ? { delivery: p.delivery } : {}), ...(p.clientId ? { clientId: p.clientId } : {}), ...(p.resume ? { resume: true } : {}) } };
    },
    result: ok,
  },
  'session.interrupt': { params: (p: { sessionId: string; redirect?: boolean }) => ({ id: p.sessionId, ...(p.redirect ? { redirect: true } : {}) }), result: ok },
  'draft.editDiscard': { result: ok },
  'session.runShell': { params: (p: { sessionId: string; command: string }) => ({ id: p.sessionId, command: p.command }) },
  'session.stopShell': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }), result: ok },
  'session.returnToChat': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.continueAfterRestart': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.terminalConversations': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.useConversation': { params: (p: { sessionId: string; providerSessionId?: string }) => ({ id: p.sessionId, ...(p.providerSessionId ? { providerSessionId: p.providerSessionId } : {}) }) },
  'session.dismissRestart': { params: (p: { sessionId: string }) => ({ id: p.sessionId }), result: ok },
  'session.startOver': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.continueOnSignIn': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.startInFolder': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.transcript': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.keepChatBranch': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }) },
  'session.cancelQueued': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }) },
  'session.restorePaused': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }) },
  'session.promoteQueued': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }) },
  'session.takeQueued': { params: (p: { sessionId: string; then: 'redirect' | 'stop' }) => ({ id: p.sessionId, then: p.then }) },
  'session.reorderQueued': { params: (p: { sessionId: string; order: string[] }) => ({ id: p.sessionId, order: p.order }) },
  'session.setPhoneAccess': { params: (p: { sessionId: string; enabled: boolean }) => ({ id: p.sessionId, enabled: p.enabled }) },
  'session.phoneState': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.measured': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.moveToBackground': { params: (p: { sessionId: string; toolUseId?: string }) => ({ id: p.sessionId, ...(p.toolUseId ? { toolUseId: p.toolUseId } : {}) }) },
  'session.stopTask': { params: (p: { sessionId: string; taskId: string }) => ({ id: p.sessionId, taskId: p.taskId }), result: ok },
  'session.jobTail': { params: (p: { sessionId: string; taskId: string; full?: boolean }) => ({ id: p.sessionId, taskId: p.taskId, ...(p.full ? { full: true } : {}) }) },
  'session.answerPermission': {
    params: (p: RpcMap['session.answerPermission']['params']) => ({
      id: p.sessionId, permissionId: p.permissionId, decision: p.decision,
      ...(p.message ? { message: p.message } : {}), ...(p.answers ? { answers: p.answers } : {}), ...(p.mode ? { mode: p.mode } : {}),
      ...(p.elicitation ? { elicitation: p.elicitation } : {}),
    }),
    result: ok,
  },
  'session.setChatOptions': { params: (p: { sessionId: string; effort?: string | null; fastMode?: boolean | null; outputStyle?: string | null; autoCompactWindow?: number | null }) => ({ id: p.sessionId, ...(p.effort !== undefined ? { effort: p.effort } : {}), ...(p.fastMode !== undefined ? { fastMode: p.fastMode } : {}), ...(p.outputStyle !== undefined ? { outputStyle: p.outputStyle } : {}), ...(p.autoCompactWindow !== undefined ? { autoCompactWindow: p.autoCompactWindow } : {}) }) },
  'session.chatOptionsInfo': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.setModel': { params: (p: { sessionId: string; model: string }) => ({ id: p.sessionId, model: p.model }), result: ok },
  'session.setMode': { params: (p: { sessionId: string; mode: string }) => ({ id: p.sessionId, mode: p.mode }), result: ok },
  'session.rename': { params: (p: { sessionId: string; title: string }) => ({ id: p.sessionId, title: p.title }) },
  'session.archive': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.resume': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.release': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.runningVersion': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.unarchive': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.fork': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.rewindPlan': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }) },
  'session.rewind': { params: (p: { sessionId: string; messageId: string; mode: RewindMode }) => ({ id: p.sessionId, messageId: p.messageId, mode: p.mode }) },
  'session.snapshotPlan': { params: (p: { sessionId: string; messageId: string }) => ({ id: p.sessionId, messageId: p.messageId }) },
  'session.snapshotRestore': { params: (p: { sessionId: string; messageId: string; paths: string[] }) => ({ id: p.sessionId, messageId: p.messageId, paths: p.paths }) },
  'session.snapshotFileDiff': { params: (p: { sessionId: string; messageId: string; path: string }) => ({ id: p.sessionId, messageId: p.messageId, path: p.path }) },
  'session.lineWhy': { params: (p: { sessionId: string; messageId: string; path: string; side: 'new' | 'old'; line: number }) => ({ id: p.sessionId, messageId: p.messageId, path: p.path, side: p.side, line: p.line }) },
  'session.snapshotUndo': { params: (p: { sessionId: string; messageId: string; undoId: string }) => ({ id: p.sessionId, messageId: p.messageId, undoId: p.undoId }) },
  'session.setPinned': { params: (p: { sessionId: string; pinned: boolean }) => ({ id: p.sessionId, pinned: p.pinned }) },
  'files.tree': {
    params: (p: { root: string; dir?: string; depth?: number }) => ({ root: p.root, dir: p.dir ?? '', depth: p.depth ?? 1 }),
    result: (r: { entries: FileNode[]; limit?: 'entries' | 'time' }) => (r.limit ? Object.assign(r.entries, { truncated: r.limit }) : r.entries),
  },
  'files.scan': {
    method: 'files.tree',
    params: (p: { root: string; depth: number }) => ({ root: p.root, dir: '', depth: p.depth }),
    result: (r: { entries: FileNode[]; truncated?: boolean; limit?: 'entries' | 'time' }) => ({ entries: r.entries, truncated: r.truncated === true, ...(r.limit ? { limit: r.limit } : {}) }),
  },
  'files.read': { params: (p: { root: string; path: string; maxBytes?: number }) => ({ root: p.root, path: p.path, as: 'text', ...(p.maxBytes !== undefined ? { maxBytes: p.maxBytes } : {}) }), result: (r: WireFile) => fileFromWire(r) },
  'files.watch': { result: (r?: { fallback?: 'budget' | 'emfile' | null }) => ({ fallback: r?.fallback ?? null }) },
  'files.watchDirs': { result: (r?: { fallback?: 'budget' | 'emfile' | null }) => ({ fallback: r?.fallback ?? null }) },
  'attention.dismiss': { result: ok },
  'attention.seen': { result: ok },
  'attention.markUnread': { result: ok },
  'window.list': { result: (r: WireWindow[]) => r.map(windowFromWire) },
};

/** session.event on the wire is `{sessionId, event:{type,…}}`; the renderer uses the flat form. */
export function sessionEventFromWire(p: { sessionId: string; event: Record<string, unknown> & { type: string } }): SessionEvent {
  return { sessionId: p.sessionId, ...p.event } as SessionEvent;
}
const EVENT_IN: Record<string, (p: never) => unknown> = {
  'session.event': sessionEventFromWire,
  'window.changed': (p: { window: WireWindow }) => ({ window: windowFromWire(p.window) }),
};

export interface HostClientDeps {
  socket(url: string): WebSocketLike;
  rpc(socket: WebSocketLike): RawRpcClient;
}
const defaultDeps: HostClientDeps = {
  socket: (url) => new WebSocket(url) as unknown as WebSocketLike,
  rpc: (s) => createRpcClient(s) as unknown as RawRpcClient,
};

export const hostUrl = (port: number, token: string | null, address = '127.0.0.1'): string => {
  const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address;
  return `ws://${host}:${port}/${token ? `?token=${encodeURIComponent(token)}` : ''}`;
};

export interface ReconnectingHostClient extends HostClient {
  /** Point at a new endpoint (host restarted, or another machine) and reconnect now. */
  setEndpoint(port: number, token: string | null, address?: string): void;
  /** The person asked: try the dropped connection again at once instead of waiting for the next try. */
  retryNow(): void;
}

/** ticket 2014: host news that redraws the window. Many chats ending together send a long run of it, one socket message each. */
const NEWS: ReadonlySet<string> = new Set(['attention.changed', 'context.changed', 'running.changed', 'power.keepAwake', 'chatAgents.changed', 'snooze.changed']);

/** Removes or re-points what held news is about, so the news before it goes first. */
const AFTER_NEWS: ReadonlySet<string> = new Set(['project.removed', 'window.changed', 'view.changed']);

/**
 * The first piece of news goes through at once; what follows before the next frame is handed over together, so it is one redraw.
 * Chat events keep their order: while anything is held, every `session.event` waits behind it. `flush` before a reply is read.
 */
function newsGate(): { pass(event: string, payload: unknown, run: () => void): void; flush(): void; drop(): void } {
  let held: Array<() => void> | null = null;
  let cancel = (): void => undefined;
  // each on its own: one that throws is reported and never takes the news behind it along
  const handOver = (q: Array<() => void>): void => { for (const run of q) { try { run(); } catch (e) { queueMicrotask(() => { throw e; }); } } };
  const take = (): Array<() => void> => { const q = held ?? []; held = null; cancel(); return q; };
  const open = (): void => {
    held = [];
    const frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : null;
    const timer = setTimeout(tick, PERF.deltaFlushFallbackMs);
    cancel = () => { if (frame !== null) cancelAnimationFrame(frame); clearTimeout(timer); };
  };
  // a frame that had something to hand over holds the next one too: at most one redraw a frame while news keeps coming
  function tick(): void { const q = take(); if (q.length === 0) return; open(); handOver(q); }
  return {
    pass(event, payload, run) {
      // a window nobody sees draws no frames: nothing is held for one
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (hidden || AFTER_NEWS.has(event)) this.flush();
      if (hidden) { run(); return; }
      const type = event === 'session.event' ? (payload as { type?: string }).type : undefined;
      const news = NEWS.has(event) || type === 'status' || type === 'session';
      if (held && (news || (held.length > 0 && event === 'session.event'))) { held.push(run); return; }
      run();
      if (news && !held) open();
    },
    flush() { if (held?.length) handOver(take()); },
    drop() { take(); },
  };
}

export function createHostClient(opts: { port: number; token: string | null; address?: string }, deps: HostClientDeps = defaultDeps): ReconnectingHostClient {
  let url = hostUrl(opts.port, opts.token, opts.address);
  const handlers = new Map<string, Set<(p: unknown) => void>>();
  const statusHandlers = new Set<(s: 'connecting' | 'open' | 'closed') => void>();
  let raw: RawRpcClient;
  /** One underlying RPC listener per event name, dropped when the last renderer handler leaves. */
  const rawSubs = new Map<string, () => void>();
  let disposed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped before the current socket is closed so its onClose cannot arm another connect. */
  let generation = 0;

  const setStatus = (s: 'connecting' | 'open' | 'closed') => statusHandlers.forEach((h) => h(s));
  const gate = newsGate();
  const subscribe = (event: string) => {
    const translate = EVENT_IN[event];
    rawSubs.set(event, raw.on(event, (p) => {
      const payload = translate ? translate(p as never) : p;
      gate.pass(event, payload, () => handlers.get(event)?.forEach((h) => h(payload)));
    }));
  };
  /** The next try while the socket is down: `retryNow` runs it at once. */
  let pending: (() => void) | undefined;
  const connect = () => {
    pending = undefined;
    const mine = generation;
    rawSubs.forEach((u) => u());
    rawSubs.clear();
    raw = deps.rpc(deps.socket(url));
    for (const event of handlers.keys()) subscribe(event);
    raw.ready.then(() => {
      if (disposed || mine !== generation) return;
      attempt = 0;
      setStatus('open');
    }, () => undefined);
    raw.onClose(() => {
      // A replaced socket must not drop the new socket's listeners or arm another timer.
      if (mine !== generation) return;
      rawSubs.forEach((u) => u());
      rawSubs.clear();
      gate.flush();
      setStatus('closed');
      if (disposed) return;
      clearTimeout(timer);
      const delay = Math.min(RENDERER.reconnect.maxMs, RENDERER.reconnect.baseMs * 2 ** attempt++);
      pending = () => {
        if (disposed || mine !== generation) return;
        setStatus('connecting');
        if (disposed || mine !== generation) return;
        connect();
      };
      timer = setTimeout(() => pending?.(), delay);
    });
  };
  connect();

  return {
    async call(method, params, options) {
      const t = T[method];
      const wireParams = t?.params ? t.params(params as never) : params;
      const result = await (options ? raw.call(t?.method ?? method, wireParams, options) : raw.call(t?.method ?? method, wireParams));
      // what the host said before this answer is applied before the answer is read
      gate.flush();
      return (t?.result ? t.result(result as never) : result) as never;
    },
    on(event, handler) {
      const fresh = !handlers.has(event);
      const set = handlers.get(event) ?? new Set();
      handlers.set(event, set);
      set.add(handler as (p: unknown) => void);
      if (fresh) subscribe(event);
      return () => {
        set.delete(handler as (p: unknown) => void);
        if (set.size === 0 && handlers.get(event) === set) {
          handlers.delete(event);
          rawSubs.get(event)?.();
          rawSubs.delete(event);
        }
      };
    },
    onStatus(handler) {
      statusHandlers.add(handler);
      return () => { statusHandlers.delete(handler); };
    },
    retryNow() {
      if (!pending) return;
      clearTimeout(timer);
      pending();
    },
    setEndpoint(port, token, address) {
      url = hostUrl(port, token, address);
      attempt = 0;
      generation += 1;
      clearTimeout(timer);
      gate.flush();
      raw.close();
      // ticket 1862: the replaced socket's own close is ignored (generation), so say it here: a restarted host is a reconnect.
      if (!disposed) { setStatus('closed'); connect(); }
    },
    close() {
      disposed = true;
      generation += 1;
      clearTimeout(timer);
      gate.drop();
      setStatus('closed');
      raw.close();
    },
  };
}

/**
 * The protocol-client view subsystem E's terminal transport needs (`Pick<RpcClient, 'call' | 'on'>`).
 * Terminal methods/events have no translator here, so they pass through to the wire unchanged.
 */
export function untypedClient(client: HostClient): Pick<RpcClient, 'call' | 'on'> & Pick<HostClient, 'onStatus'> {
  return {
    onStatus: (cb) => client.onStatus(cb),
    call: ((method: string, params: unknown) => client.call(method as keyof RpcMap, params as never)) as RpcClient['call'],
    on: ((event: string, cb: (p: unknown) => void) => client.on(event as keyof EventMap, cb as never)) as RpcClient['on'],
  };
}
