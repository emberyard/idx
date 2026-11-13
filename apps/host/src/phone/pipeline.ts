import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { LINK_HOST } from '@idx/protocol';
import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';
import { PHONE_COMPAT, featureOfMethod, isVersionString, type ProtocolRange } from '@idx/protocol/config-compat';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeRequest, encodeResult, type DecodedFrame } from '@idx/protocol/rpc';
import type { Log } from '../context.js';
import { eventAllowed, type GuardResult, type PhoneCaller } from './guard.js';
import { decideLockScreenAnswer, type LockScreenGateResult } from './lock-screen-deny.js';
import { phoneKnowsCodex, shapeWireForPhone } from './old-phone-wire.js';
import type { PhoneStore, StoredDevice } from './phone-store.js';

/**
 * IDX-1185 (spec §5.1): one pipeline for every phone transport. The Wi-Fi / Tailscale socket and the relay's Noise session
 * both hand their text frames here; the same guard runs, and the same host handlers answer (through the host's own RPC
 * socket on loopback). There is no second implementation of any method.
 */
export interface PhoneConn {
  /** `droppable`: a pushed event, which a transport under pressure may shed (and must say so). Replies are never droppable. */
  send(frame: string, droppable?: boolean): void;
  close(code: number, reason: string): void;
  onMessage(cb: (text: string) => void): void;
  onClose(cb: () => void): void;
}

export interface PipelineDeps {
  /** The host's own RPC socket, with its token (loopback only). */
  upstreamUrl: () => string;
  guard: (method: string, params: unknown, caller: PhoneCaller) => Promise<GuardResult>;
  store: PhoneStore;
  log: Log;
  onAnswer?: ((permissionId: string, decision: string) => void) | undefined;
  /**
   * IDX-1185: a lock-screen Deny (`lockScreen: true`) is forwarded only when this passes.
   * Absent fails closed. An in-app Deny does not call it.
   */
  lockScreen?: ((sessionId: string, permissionId: string) => LockScreenGateResult) | undefined;
  onStop?: ((sessionId: string) => void) | undefined;
  onSessionCall?: ((sessionId: string) => void) | undefined;
}

export interface PipelineCtx {
  device: StoredDevice;
  /** Who is calling, read at each call (the relay re-reads kind, lock and expiry from the store). Null = no longer paired. */
  caller: () => PhoneCaller | null;
  /** The path named on the decision line. */
  phonePath: 'tailscale' | 'lan' | 'relay';
  surface: 'phone' | 'desktop';
  /** Rate limit for this socket. */
  take: () => boolean;
  /** Last-seen bookkeeping after a call passes the pairing check. */
  touch: () => void;
  /**
   * Methods the transport answers itself (the relay's step-up challenge). Returns undefined for any other method.
   * Runs after the pairing and rate checks, before the guard; it must enforce its own rules.
   */
  local?: ((method: string, params: unknown, caller: PhoneCaller) => Promise<unknown> | undefined) | undefined;
}

/** Requests held while the loopback socket opens. A phone cannot queue more than this. */
const MAX_WAITING = LINK_HOST.pipelineQueue;

const protocolOf = (v: unknown): ProtocolRange | null => {
  const r = v as { current?: unknown; min?: unknown } | null;
  return r && Number.isInteger(r.current) && Number.isInteger(r.min) ? { current: r.current as number, min: r.min as number } : null;
};

export function servePhone(conn: PhoneConn, deps: PipelineDeps, ctx: PipelineCtx): void {
  const { device } = ctx;
  const upstream = new WebSocket(deps.upstreamUrl());
  const waiting: string[] = [];
  /** Feature ids this socket advertised in host.hello. Empty until then, so alerts-fcm stays closed. */
  let advertised = new Set<string>();
  /** What this socket's phone said it is. Until hello, the version stored at pairing. Unknown stays on the old-phone wire. */
  let phoneVersion: string | undefined = device.app?.version;
  let open = true;
  const frameForPhone = (raw: string, decoded: DecodedFrame): string => {
    if (ctx.surface !== 'phone' || phoneKnowsCodex(phoneVersion)) return raw;
    if (decoded.kind === 'result') {
      const result = shapeWireForPhone(decoded.frame.result, phoneVersion);
      return result === decoded.frame.result ? raw : encodeResult(decoded.frame.id, result);
    }
    if (decoded.kind === 'notification') {
      const params = shapeWireForPhone(decoded.frame.params, phoneVersion);
      return params === decoded.frame.params ? raw : encodeNotification(decoded.frame.method, params);
    }
    return raw;
  };
  const toPhone = (frame: string, droppable = false): void => { if (open) conn.send(frame, droppable); };
  const toHost = (frame: string): void => {
    if (upstream.readyState === WebSocket.OPEN) upstream.send(frame);
    else if (upstream.readyState === WebSocket.CONNECTING && waiting.length < MAX_WAITING) waiting.push(frame);
  };
  upstream.on('open', () => { for (const f of waiting.splice(0)) upstream.send(f); });
  upstream.on('error', (err) => deps.log('phone upstream error', err));
  upstream.on('close', () => { if (open) conn.close(PHONE_REMOTE.wsCloseHostGone, 'host closed'); });
  upstream.on('message', (data, isBinary) => {
    if (isBinary) return;
    const raw = data.toString();
    const decoded = decodeFrame(raw);
    if (!decoded) return;
    if (decoded.kind === 'notification') {
      const eventOk = ctx.surface === 'desktop'
        ? (DESKTOP_BROWSER.events as readonly string[]).includes(decoded.frame.method)
        : eventAllowed(decoded.frame.method);
      const guest = ctx.caller()?.kind === 'guest';
      if (eventOk && (!guest || guestEvent(decoded.frame.method))) toPhone(frameForPhone(raw, decoded), true);
      return;
    }
    if (decoded.kind === 'result' || decoded.kind === 'error') toPhone(decoded.kind === 'result' ? frameForPhone(raw, decoded) : raw);
  });
  conn.onMessage((text) => {
    const decoded = decodeFrame(text);
    if (!decoded || decoded.kind !== 'request') return toPhone(encodeError(null, new RpcError(RpcErrorCode.InvalidRequest, 'Invalid request')));
    const { id, method, params } = decoded.frame;
    if (ctx.surface === 'desktop' && !(DESKTOP_BROWSER.methods as readonly string[]).includes(method)) {
      return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, DESKTOP_BROWSER.copy.unavailable)));
    }
    const caller = ctx.caller();
    if (!caller) return void conn.close(PHONE_REMOTE.wsCloseRevoked, 'removed');
    if (!ctx.take()) return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, 'Too many requests. Slow down.')));
    ctx.touch();
    const local = ctx.local?.(method, params, caller);
    if (local) {
      void local.then(
        (result) => toPhone(encodeResult(id, result)),
        (err: unknown) => toPhone(encodeError(id, err instanceof RpcError ? err : new RpcError(RpcErrorCode.Forbidden, 'Not available.'))),
      );
      return;
    }
    void deps.guard(method, params, caller).then((g) => {
      if (!open) return; // the link dropped while the guard ran: a pressed Allow is never applied late (§5.8)
      // Second review: removed (any path) while the guard ran: nothing is forwarded, whatever the transport did.
      if (!ctx.caller()) return void conn.close(PHONE_REMOTE.wsCloseRevoked, 'removed');
      if (!g.ok) return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, g.message)));
      if (method === 'session.answerPermission') {
        const decided = decideLockScreenAnswer(g.params, () => {
          const raw = g.params as { id?: unknown; permissionId?: unknown };
          const sessionId = typeof raw.id === 'string' ? raw.id : '';
          const permissionId = typeof raw.permissionId === 'string' ? raw.permissionId : '';
          return deps.lockScreen?.(sessionId, permissionId) ?? { ok: false, reason: 'expired' };
        });
        if (decided.kind === 'refuse') return toPhone(encodeError(id, new RpcError(RpcErrorCode.Conflict, decided.reason)));
        if (decided.kind === 'forward') g.params = decided.params;
        const a = g.params as { permissionId?: unknown; decision?: unknown };
        if (typeof a.permissionId === 'string' && typeof a.decision === 'string') deps.onAnswer?.(a.permissionId, a.decision);
        // IDX-1183: the transcript's decision line says it came from the phone (set here, from the transport, never taken from what the phone sends).
        // IDX-1185: "Face ID" only when the guard verified a step-up for this very call.
        g.params = { ...(g.params as object), via: 'phone', phoneName: device.name, phonePath: ctx.phonePath, ...(g.stepUp === true ? { phoneAssurance: 'face-id' } : {}) };
      }
      {
        const a = g.params as { id?: unknown; sessionId?: unknown } | null;
        const sid = typeof a?.sessionId === 'string' ? a.sessionId : method.startsWith('session.') && typeof a?.id === 'string' ? a.id : null;
        if (sid) { try { deps.onSessionCall?.(sid); } catch { /* never blocks the call */ } }
      }
      if (method === 'host.hello') {
        // IDX-746: the phone's own version, for Settings ▸ Phone (versions only; the hello itself is answered by the host).
        const a = g.params as { appVersion?: unknown; protocol?: unknown; features?: unknown } | null;
        const v = isVersionString(a?.appVersion) ? a.appVersion : undefined;
        if (v) phoneVersion = v;
        const pr = protocolOf(a?.protocol) ?? undefined;
        if (v || pr) deps.store.setApp(device.id, { version: v, protocol: pr });
        advertised = new Set(Array.isArray(a?.features) ? a.features.filter((x): x is string => typeof x === 'string' && x.length <= PHONE_COMPAT.versionMaxChars) : []);
      }
      // IDX-1134: fcm answers exist only for a phone that advertised alerts-fcm on this socket.
      const feat = featureOfMethod(method);
      if (feat?.id === 'alerts-fcm' && !advertised.has(feat.id)) {
        return toPhone(encodeError(id, new RpcError(PHONE_COMPAT.notSupportedCode, PHONE_COMPAT.copy.notSupported(feat.id, feat.since), { feature: feat.id, since: feat.since })));
      }
      if (method === 'session.interrupt') {
        const a = g.params as { id?: unknown };
        if (typeof a.id === 'string') deps.onStop?.(a.id);
      }
      toHost(encodeRequest(id, method, g.params));
    }, (err: unknown) => {
      deps.log('phone guard failed', err);
      toPhone(encodeError(id, new RpcError(RpcErrorCode.InternalError, 'Internal error')));
    });
  });
  conn.onClose(() => {
    open = false;
    waiting.length = 0;
    upstream.close();
  });
}

/** A guest (view only) gets the events that describe what it may read; nothing else is pushed to it. */
function guestEvent(event: string): boolean {
  return event === 'session.event' || event === 'attention.changed' || event === 'project.changed' || event === 'project.removed';
}
