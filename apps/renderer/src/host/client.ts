import { RENDERER } from '#config';
import type {
  EventMap, FileContent, FileNode, HostClient, PanelLayout, PanelTab, RendererLayout, RpcMap, SessionEvent, Window, WireWindow,
} from './rpc';
import { createRpcClient, type WebSocketLike } from '@idx/protocol/rpc';

/**
 * The protocol client as this adapter drives it: method/event names are strings here because the
 * renderer's `RpcMap` names are translated (see `T`). A's `createRpcClient` validates every result
 * and event against its zod maps.
 */
export interface RawRpcClient {
  readonly ready: Promise<void>;
  call(method: string, params: unknown): Promise<unknown>;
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
  return { sidebarCollapsed: !l.sidebarOpen, rightPanel: l.rightPanel.open ? l.rightPanel.tab : null, rightPanelTab: l.rightPanel.tab };
}
export function layoutFromWire(w: PanelLayout | undefined): RendererLayout {
  const tab: PanelTab = w?.rightPanel ?? w?.rightPanelTab ?? 'files';
  return { sidebarOpen: !(w?.sidebarCollapsed ?? false), rightPanel: { open: w?.rightPanel != null, tab } };
}
/**
 * Last wire layout seen per window. The host replaces `layout` wholesale on save, so the renderer's
 * keys are merged over whatever else is stored there (e.g. keys the desktop writes).
 */
const wireLayouts = new Map<string, PanelLayout>();
const windowFromWire = (w: WireWindow): Window => {
  wireLayouts.set(w.id, w.layout ?? {});
  return { ...w, layout: layoutFromWire(w.layout) };
};

// ---------- files ----------
const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', pdf: 'application/pdf',
};
export const mimeFromPath = (path: string): string =>
  MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

interface WireFile { path: string; encoding: 'utf8' | 'base64'; content: string; size: number }
const fileFromWire = (f: WireFile): FileContent =>
  f.encoding === 'utf8' ? { kind: 'text', text: f.content } : { kind: 'binary', mime: mimeFromPath(f.path), size: f.size };

// ---------- method translation ----------
type Translator = { method?: string; params?: (p: never) => unknown; result?: (r: never) => unknown };
const ok = () => undefined;
const T: Partial<Record<keyof RpcMap, Translator>> = {
  'project.open': { params: (p: { projectId: string }) => ({ id: p.projectId }) },
  'session.messages': { params: (p: { sessionId: string }) => ({ id: p.sessionId }) },
  'session.send': {
    params: (p: RpcMap['session.send']['params']) => {
      const images = p.attachments.filter((a) => a.kind === 'image').map((a) => a.path);
      const files = p.attachments.filter((a) => a.kind === 'file').map((a) => a.path);
      // Non-image files are referenced by path in the prompt (the CLI reads them with its own tools).
      const text = files.length ? `${p.text}\n\n${files.map((f) => `@${f}`).join(' ')}` : p.text;
      return { id: p.sessionId, input: { text, ...(images.length ? { images } : {}), ...(p.delivery ? { delivery: p.delivery } : {}) } };
    },
    result: ok,
  },
  'session.interrupt': { params: (p: { sessionId: string }) => ({ id: p.sessionId }), result: ok },
  'session.answerPermission': {
    params: (p: RpcMap['session.answerPermission']['params']) => ({ id: p.sessionId, permissionId: p.permissionId, decision: p.decision }),
    result: ok,
  },
  'session.setModel': { params: (p: { sessionId: string; model: string }) => ({ id: p.sessionId, model: p.model }), result: ok },
  'session.setMode': { params: (p: { sessionId: string; mode: string }) => ({ id: p.sessionId, mode: p.mode }), result: ok },
  'files.tree': {
    params: (p: { projectId: string; dir?: string }) => ({ projectId: p.projectId, ...(p.dir ? { dir: p.dir } : {}) }),
    result: (r: FileNode[]) => r,
  },
  'files.read': { result: (r: WireFile) => fileFromWire(r) },
  'files.watch': { params: (p: { projectId: string }) => ({ projectId: p.projectId, watch: true }), result: ok },
  'window.list': { result: (r: WireWindow[]) => r.map(windowFromWire) },
  'window.saveLayout': {
    params: (p: RpcMap['window.saveLayout']['params']) => ({
      id: p.windowId,
      projectIds: p.projectIds,
      activeProjectId: p.activeProjectId,
      layout: { ...wireLayouts.get(p.windowId), ...layoutToWire(p.layout) },
    }),
    result: ok,
  },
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

export const hostUrl = (port: number, token: string | null): string =>
  `ws://127.0.0.1:${port}/${token ? `?token=${encodeURIComponent(token)}` : ''}`;

export interface ReconnectingHostClient extends HostClient {
  /** Point at a new endpoint (host restarted) and reconnect now. */
  setEndpoint(port: number, token: string | null): void;
}

export function createHostClient(opts: { port: number; token: string | null }, deps: HostClientDeps = defaultDeps): ReconnectingHostClient {
  let url = hostUrl(opts.port, opts.token);
  const handlers = new Map<string, Set<(p: unknown) => void>>();
  const statusHandlers = new Set<(s: 'connecting' | 'open' | 'closed') => void>();
  let raw: RawRpcClient;
  /** One underlying RPC listener per event name, dropped when the last renderer handler leaves. */
  const rawSubs = new Map<string, () => void>();
  let disposed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const setStatus = (s: 'connecting' | 'open' | 'closed') => statusHandlers.forEach((h) => h(s));
  const subscribe = (event: string) => {
    const translate = EVENT_IN[event];
    rawSubs.set(event, raw.on(event, (p) => {
      const payload = translate ? translate(p as never) : p;
      handlers.get(event)?.forEach((h) => h(payload));
    }));
  };
  const connect = () => {
    raw = deps.rpc(deps.socket(url));
    for (const event of handlers.keys()) subscribe(event);
    raw.ready.then(() => { attempt = 0; setStatus('open'); }, () => undefined);
    raw.onClose(() => {
      rawSubs.forEach((u) => u());
      rawSubs.clear();
      if (disposed) return;
      setStatus('closed');
      const delay = Math.min(RENDERER.reconnect.maxMs, RENDERER.reconnect.baseMs * 2 ** attempt++);
      timer = setTimeout(() => { setStatus('connecting'); connect(); }, delay);
    });
  };
  connect();

  return {
    async call(method, params) {
      const t = T[method];
      const wireParams = t?.params ? t.params(params as never) : params;
      const result = await raw.call(t?.method ?? method, wireParams);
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
    setEndpoint(port, token) {
      url = hostUrl(port, token);
      attempt = 0;
      raw.close();
    },
    close() {
      disposed = true;
      clearTimeout(timer);
      raw.close();
    },
  };
}

/** E's terminal transport takes an untyped `{call, on}`; unknown methods pass through `call` untranslated. */
export function untypedClient(client: HostClient): { call(method: string, params: unknown): Promise<unknown>; on(event: string, cb: (p: unknown) => void): () => void } {
  return {
    call: (method, params) => client.call(method as keyof RpcMap, params as never),
    on: (event, cb) => client.on(event as keyof EventMap, cb as never),
  };
}
