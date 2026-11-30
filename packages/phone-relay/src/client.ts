import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { asBytes, b64urlEncode, pskFromB64, text, utf8, wipe } from './bytes.js';
import { KIND_CLOSE, KIND_DATA, KIND_HELLO, decodeRelay, encodeRelay, type RelayFrame } from './frame.js';
import { RelayCryptoError, startPhoneSession, type RelaySession } from './session.js';

export { b64urlEncode, pskFromB64 } from './bytes.js';
export { keyIdOf } from './session.js';

/** A socket that can carry binary frames. Node's `ws` and the browser WebSocket both fit. */
export interface RawSocket {
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: unknown) => void): void;
}

export interface PairRelayOptions {
  socket: RawSocket;
  psk: Uint8Array;
  roomId: string;
  code: string;
  name: string;
  appVersion: string;
  protocol: { current: number; min: number };
  features: readonly string[];
  timeoutMs: number;
  /** IDX-1347: more fields for the pairing message (the native app's step-up key). Inside the seal, never in the clear. */
  extra?: Record<string, unknown>;
  /** IDX-1347: the secure random source (the iPhone app passes its native one). Default: `crypto.getRandomValues`. */
  random?: (n: number) => Uint8Array;
  /** IDX-1347: wait for the Mac's `ready` after `rotated` (the sealed home Wi-Fi path sends it once the pairing is committed). */
  awaitReady?: boolean;
}

export type PairRelayResult =
  | { ok: true; token: string; deviceId: string; addresses: string[]; psk: string; stepUpMacId?: string; features?: string[]; /** IDX-1356: the Mac's public id (its Bonjour advert's). */ findId?: string }
  | { ok: false; error: string; /** IDX-1347: the secret was refused (no handshake): the other side does not hold it (any more). */ sealRefused?: true;
    /** IDX-1365: the Mac itself answered inside the seal with this error (it was reached; the pairing was refused). */ macRefused?: true };

class Frames {
  private q: RelayFrame[] = [];
  private waiters: ((f: RelayFrame | null) => void)[] = [];
  private dead = false;
  push(f: RelayFrame): void {
    const w = this.waiters.shift();
    if (w) w(f);
    else this.q.push(f);
  }
  end(): void {
    this.dead = true;
    for (const w of this.waiters.splice(0)) w(null);
  }
  next(): Promise<RelayFrame | null> {
    const first = this.q.shift();
    if (first) return Promise.resolve(first);
    if (this.dead) return Promise.resolve(null);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

function attach(socket: RawSocket): Frames {
  const frames = new Frames();
  socket.addEventListener('message', (event) => {
    const data = typeof event === 'object' && event !== null && 'data' in event ? (event as { data: unknown }).data : undefined;
    void asBytes(data).then((bytes) => {
      if (!bytes) { socket.close(); frames.end(); return; }
      const frame = decodeRelay(bytes);
      if (!frame) { socket.close(); frames.end(); return; }
      frames.push(frame);
    });
  });
  socket.addEventListener('close', () => frames.end());
  socket.addEventListener('error', () => frames.end());
  return frames;
}

function waitOpen(socket: RawSocket): Promise<void> {
  if (socket.readyState === 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('close', () => reject(new Error('closed')));
    socket.addEventListener('error', () => reject(new Error('closed')));
  });
}

function sendData(socket: RawSocket, conn: bigint, payload: Uint8Array): void {
  if (socket.readyState === 1) socket.send(encodeRelay(KIND_DATA, conn, payload));
}

async function handshake(socket: RawSocket, frames: Frames, psk: Uint8Array, roomId: string, random?: (n: number) => Uint8Array, progress?: { announced: boolean }): Promise<{ session: RelaySession; conn: bigint }> {
  let conn: bigint | null = null;
  let session: RelaySession | null = null;
  let hello: Uint8Array | null = null;
  for (;;) {
    const frame = await frames.next();
    if (!frame) throw new Error('closed');
    if (frame.kind === KIND_CLOSE) throw new Error('closed');
    if (conn === null) {
      if (frame.kind !== KIND_HELLO) continue;
      conn = frame.conn;
      const started = startPhoneSession({ psk, roomId, ...(random ? { random } : {}) });
      session = started.session;
      hello = started.hello;
      sendData(socket, conn, hello);
      if (progress) progress.announced = true;
      continue;
    }
    if (frame.kind !== KIND_DATA || !session) continue;
    let out: { reply: Uint8Array[]; messages: Uint8Array[] };
    try { out = session.receive(frame.payload); } catch (e) {
      if (e instanceof RelayCryptoError) throw e;
      throw new RelayCryptoError('refused');
    }
    for (const reply of out.reply) sendData(socket, conn, reply);
    if (session.ready) return { session, conn };
  }
}

async function nextPlain(socket: RawSocket, frames: Frames, session: RelaySession, conn: bigint): Promise<unknown | null> {
  for (;;) {
    const frame = await frames.next();
    if (!frame || frame.kind === KIND_CLOSE) return null;
    if (frame.kind !== KIND_DATA) continue;
    const out = session.receive(frame.payload);
    for (const reply of out.reply) sendData(socket, conn, reply);
    const msg = out.messages[0];
    if (!msg) continue;
    try { return JSON.parse(text(msg)) as unknown; } catch { return null; }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e); });
  });
}

/**
 * Pair through an already-opening phone socket. Closes it when finished.
 * The returned `psk` is the rotated one; the QR secret is not kept.
 */
export async function pairThroughRelay(opts: PairRelayOptions): Promise<PairRelayResult> {
  const frames = attach(opts.socket);
  const progress = { opened: false, announced: false, sealed: false };
  try {
    return await withTimeout(runPair(opts, frames, progress), opts.timeoutMs);
  } catch {
    // Refused = the other side took our hello and never sealed: it does not hold this secret. A reset before that is just a failure.
    return { ok: false, error: 'failed', ...(progress.announced && !progress.sealed ? { sealRefused: true as const } : {}) };
  } finally {
    try { opts.socket.close(); } catch { /* already closed */ }
    wipe(opts.psk);
  }
}

async function runPair(opts: PairRelayOptions, frames: Frames, progress: { opened: boolean; announced: boolean; sealed: boolean }): Promise<PairRelayResult> {
  await waitOpen(opts.socket);
  progress.opened = true;
  const { session, conn } = await handshake(opts.socket, frames, opts.psk, opts.roomId, opts.random, progress);
  progress.sealed = true;
  sendData(opts.socket, conn, session.send(utf8(JSON.stringify({
    ...(opts.extra ?? {}), t: 'pair', code: opts.code, name: opts.name, client: 'native', appVersion: opts.appVersion, protocol: opts.protocol, features: opts.features,
  }))));
  const paired = await nextPlain(opts.socket, frames, session, conn);
  if (!paired || typeof paired !== 'object') return { ok: false, error: 'failed' };
  const row = paired as { t?: unknown; error?: unknown; token?: unknown; deviceId?: unknown; addresses?: unknown; stepUp?: unknown; features?: unknown };
  if (row.t === 'error') return { ok: false, error: typeof row.error === 'string' ? row.error : 'failed', macRefused: true };
  if (row.t !== 'paired' || typeof row.token !== 'string' || typeof row.deviceId !== 'string') return { ok: false, error: 'failed' };
  const rotate = await nextPlain(opts.socket, frames, session, conn);
  const next = rotate && typeof rotate === 'object' ? (rotate as { t?: unknown; psk?: unknown }) : null;
  if (!next || next.t !== 'rotate' || typeof next.psk !== 'string' || !PHONE_RELAY.pskRe.test(next.psk)) return { ok: false, error: 'failed' };
  sendData(opts.socket, conn, session.send(utf8(JSON.stringify({ t: 'rotated' }))));
  if (opts.awaitReady) {
    // Nothing is kept until the Mac says the pairing is committed: a lost `rotated` must not leave a pairing the Mac undid.
    const ready = await nextPlain(opts.socket, frames, session, conn);
    if (!ready || typeof ready !== 'object' || (ready as { t?: unknown }).t !== 'ready') return { ok: false, error: 'failed' };
  }
  const addresses = Array.isArray(row.addresses) ? row.addresses.filter((a): a is string => typeof a === 'string') : [];
  session.wipe();
  const macId = row.stepUp && typeof row.stepUp === 'object' ? (row.stepUp as { macId?: unknown }).macId : undefined;
  const features = Array.isArray(row.features) ? row.features.filter((f): f is string => typeof f === 'string') : undefined;
  const findId = typeof (row as { findId?: unknown }).findId === 'string' && /^[0-9a-f]{16}$/.test((row as { findId: string }).findId) ? (row as { findId: string }).findId : undefined;
  return { ok: true, token: row.token, deviceId: row.deviceId, addresses, psk: next.psk, ...(typeof macId === 'string' ? { stepUpMacId: macId } : {}), ...(features ? { features } : {}), ...(findId ? { findId } : {}) };
}

export interface SealOptions {
  psk: Uint8Array;
  roomId: string;
  token: string;
  timeoutMs: number;
  onUnpaired?: () => void;
  /** IDX-1347: the other side took this phone's hello and never sealed: it does not hold this phone's secret (any more). */
  onRefused?: () => void;
  /** IDX-1347: the secure random source (see PairRelayOptions.random). */
  random?: (n: number) => Uint8Array;
}

/**
 * A phone socket that speaks the Mac's JSON API. `open` fires only after the seal and the device token are accepted.
 */
export function sealPhoneSocket(raw: RawSocket, opts: SealOptions): WebSocketLike {
  const st = { ready: 0 };
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const emit = (type: string, event?: unknown): void => {
    for (const fn of listeners.get(type) ?? []) fn(event ?? {});
  };
  let session: RelaySession | null = null;
  let conn: bigint | null = null;
  const sendPlain = (plain: Uint8Array): void => {
    if (session && conn !== null && st.ready === 1) sendData(raw, conn, session.send(plain));
  };
  const fail = (unpaired = false): void => {
    if (st.ready === 3) return;
    st.ready = 3;
    if (unpaired) opts.onUnpaired?.();
    session?.wipe();
    try { raw.close(); } catch { /* already closed */ }
    emit('close');
  };
  const api: WebSocketLike = {
    get readyState() { return st.ready; },
    send(data: string) { sendPlain(utf8(data)); },
    close() { fail(false); },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
  };
  const frames = attach(raw);
  const progress = { announced: false, sealed: false };
  void (async () => {
    let authed = false;
    try {
      await withTimeout((async () => {
        await waitOpen(raw);
        const opened = await handshake(raw, frames, opts.psk, opts.roomId, opts.random, progress);
        progress.sealed = true;
        session = opened.session;
        conn = opened.conn;
        sendPlainWait(raw, conn, session, utf8(JSON.stringify({ t: 'auth', token: opts.token })));
        const reply = await nextPlain(raw, frames, session, conn);
        const row = reply && typeof reply === 'object' ? reply as { t?: unknown; error?: unknown } : null;
        if (!row || row.t === 'error') {
          fail(row?.error === 'unauthorized');
          return;
        }
        if (row.t !== 'authed') { fail(false); return; }
        authed = true;
      })(), opts.timeoutMs);
    } catch {
      if (progress.announced && !progress.sealed) opts.onRefused?.();
      fail(false);
      return;
    }
    if (!authed || !session || conn === null || st.ready === 3) return;
    st.ready = 1;
    emit('open');
    try {
      for (;;) {
        const msg = await nextPlain(raw, frames, session, conn);
        if (msg === null) { fail(false); return; }
        emit('message', { data: typeof msg === 'string' ? msg : JSON.stringify(msg) });
      }
    } catch {
      fail(false);
    }
  })();
  return api;
}

function sendPlainWait(raw: RawSocket, conn: bigint, session: RelaySession, plain: Uint8Array): void {
  sendData(raw, conn, session.send(plain));
}


