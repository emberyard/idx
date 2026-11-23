import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { asBytes, text, utf8 } from './bytes.js';
import type { RawSocket } from './client.js';
import { startFindPhone, type FindSession } from './find-session.js';
import type { DeviceSecurity } from './link-client.js';

/**
 * IDX-1356: the phone half of the find pairing (the iPhone app uses it; tests run it against the real Mac code). One socket to the
 * Mac's sealed listener at `/v1/find`: the key exchange, the code shown on the phone, the hello (name and device key), then the wait
 * for the click on the Mac. Only after Allow does the phone ask for its pairing, and only then do the token and the sealed secret come.
 */

export type FindError = 'macClosed' | 'denied' | 'ignored' | 'busy' | 'limited' | 'expired' | 'failed' | 'full' | 'cancelled';

export type FindPairResult =
  | { ok: true; token: string; deviceId: string; addresses: string[]; psk: string; room: string; findId?: string; stepUpMacId?: string; features?: string[] }
  | { ok: false; error: FindError };

type RawCtor = new (url: string) => RawSocket & { binaryType?: string };

/** `http://192.168.1.5:47626` -> `ws://192.168.1.5:47626/v1/find`. Null for anything that is not plain http. */
export function findSocketOf(origin: string): string | null {
  if (!origin.startsWith('http://')) return null;
  return `ws://${origin.slice('http://'.length).replace(/\/+$/, '')}${PHONE_FIND.path}`;
}

const ERRORS = new Set<string>(['macClosed', 'denied', 'ignored', 'busy', 'limited', 'expired', 'failed', 'full']);

export async function findPair(opts: {
  /** The Mac's sealed listener as found (`http://<ip>:<port>`). */
  origin: string;
  /** The Bonjour service type it was found under (bound into the exchange). */
  scope: string;
  name: string;
  appVersion: string;
  sec: DeviceSecurity;
  /** Called once the code is known: the phone shows it. */
  onCode: (code: string) => void;
  /** Called when the Mac put the prompt on screen. */
  onAsked?: () => void;
  /** This phone's earlier pairing with this Mac (sent only after Allow; the old token proves it). */
  replaces?: { deviceId: string; token: string } | undefined;
  /** Set to cancel (the person tapped Cancel): the socket closes, the Mac's prompt goes away. */
  cancel?: { current: boolean; close?: () => void };
  Ws?: RawCtor;
}): Promise<FindPairResult> {
  const url = findSocketOf(opts.origin);
  if (!url) return { ok: false, error: 'failed' };
  let stepUpKey: string;
  try { stepUpKey = await opts.sec.publicKey(); } catch { return { ok: false, error: 'failed' }; }
  const Ws = opts.Ws ?? (globalThis.WebSocket as unknown as RawCtor);
  const ws = new Ws(url);
  try { ws.binaryType = 'arraybuffer'; } catch { /* default is fine */ }
  let session: FindSession | null = null;
  const queue: Uint8Array[] = [];
  const waiters: ((m: Uint8Array | null) => void)[] = [];
  let closed = false;
  const push = (m: Uint8Array | null): void => {
    if (m === null) { closed = true; for (const w of waiters.splice(0)) w(null); return; }
    const w = waiters.shift();
    if (w) w(m); else queue.push(m);
  };
  const next = (ms: number): Promise<Uint8Array | null> => {
    const first = queue.shift();
    if (first) return Promise.resolve(first);
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const t = setTimeout(() => { const i = waiters.indexOf(done); if (i >= 0) waiters.splice(i, 1); resolve(null); }, ms);
      const done = (m: Uint8Array | null): void => { clearTimeout(t); resolve(m); };
      waiters.push(done);
    });
  };
  ws.addEventListener('message', (event) => {
    const data = typeof event === 'object' && event !== null && 'data' in event ? (event as { data: unknown }).data : undefined;
    void asBytes(data).then((b) => push(b ?? null));
  });
  ws.addEventListener('close', () => push(null));
  ws.addEventListener('error', () => push(null));
  if (opts.cancel) opts.cancel.close = () => { try { ws.close(); } catch { /* closed */ } };
  const send = (bytes: Uint8Array): void => { if (ws.readyState === 1) ws.send(bytes); };
  const sendJson = (v: unknown): void => { if (session) send(session.send(utf8(JSON.stringify(v)))); };
  const readJson = async (ms: number): Promise<Record<string, unknown> | null> => {
    for (;;) {
      const m = await next(ms);
      if (!m || !session) return null;
      const out = session.receive(m);
      for (const r of out.reply) send(r);
      const plain = out.messages[0];
      if (!plain) continue;
      try {
        const v = JSON.parse(text(plain)) as unknown;
        return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
      } catch { return null; }
    }
  };
  const errorOf = (row: Record<string, unknown> | null): FindError => {
    if (opts.cancel?.current) return 'cancelled';
    const e = row?.t === 'error' && typeof row.error === 'string' ? row.error : 'failed';
    return (ERRORS.has(e) ? e : 'failed') as FindError;
  };
  try {
    await new Promise<void>((resolve, reject) => {
      if (ws.readyState === 1) return resolve();
      const t = setTimeout(() => reject(new Error('timeout')), PHONE_FIND.handshakeMs);
      ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
      ws.addEventListener('close', () => { clearTimeout(t); reject(new Error('closed')); });
      ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('closed')); });
    });
    const started = startFindPhone({ scope: opts.scope, random: (n) => opts.sec.random(n) });
    session = started.session;
    send(started.commit);
    const keys = await next(PHONE_FIND.handshakeMs);
    if (!keys) return { ok: false, error: errorOf(null) };
    const out = session.receive(keys);
    for (const r of out.reply) send(r);
    const code = session.code();
    if (!session.ready || !code) return { ok: false, error: 'failed' };
    opts.onCode(code);
    // Before Allow the Mac learns only what it shows: this phone's name and its public device key (who it is, for the limits).
    sendJson({ t: 'hello', name: opts.name, stepUpKey, appVersion: opts.appVersion, protocol: PHONE_COMPAT.protocol });
    const asked = await readJson(PHONE_FIND.handshakeMs);
    if (!asked || asked.t !== 'asked') return { ok: false, error: errorOf(asked) };
    opts.onAsked?.();
    const answer = await readJson(PHONE_FIND.requestMs + PHONE_FIND.handshakeMs);
    if (!answer || answer.t !== 'allowed') return { ok: false, error: errorOf(answer) };
    sendJson({ t: 'pair', ...(opts.replaces ? { replaces: opts.replaces } : {}), features: PHONE_COMPAT.features.map((f) => f.id) });
    const paired = await readJson(PHONE_FIND.finishMs);
    if (!paired || paired.t !== 'paired' || typeof paired.token !== 'string' || typeof paired.deviceId !== 'string' || typeof paired.room !== 'string') return { ok: false, error: errorOf(paired) };
    const rotate = await readJson(PHONE_FIND.finishMs);
    if (!rotate || rotate.t !== 'rotate' || typeof rotate.psk !== 'string' || !PHONE_RELAY.pskRe.test(rotate.psk)) return { ok: false, error: 'failed' };
    sendJson({ t: 'rotated' });
    // Nothing is kept until the Mac says the pairing is committed.
    const ready = await readJson(PHONE_FIND.finishMs);
    if (!ready || ready.t !== 'ready') return { ok: false, error: 'failed' };
    const addresses = Array.isArray(paired.addresses) ? paired.addresses.filter((a): a is string => typeof a === 'string') : [];
    const macId = paired.stepUp && typeof paired.stepUp === 'object' ? (paired.stepUp as { macId?: unknown }).macId : undefined;
    const features = Array.isArray(paired.features) ? paired.features.filter((f): f is string => typeof f === 'string') : undefined;
    return {
      ok: true, token: paired.token, deviceId: paired.deviceId, addresses, psk: rotate.psk, room: paired.room,
      ...(typeof paired.findId === 'string' ? { findId: paired.findId } : {}),
      ...(typeof macId === 'string' ? { stepUpMacId: macId } : {}), ...(features ? { features } : {}),
    };
  } catch {
    return { ok: false, error: opts.cancel?.current ? 'cancelled' : 'failed' };
  } finally {
    session?.wipe();
    try { ws.close(); } catch { /* closed */ }
  }
}
