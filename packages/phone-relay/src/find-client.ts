import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_FIND, findPairingOn } from '@idx/protocol/config-phone-find';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { asBytes, b64urlEncode, pskFromB64, text, utf8, wipe } from './bytes.js';
import type { RawSocket } from './client.js';
import { findHelloMessage, findIdent, findProof, readFindRefusal, startFindPhone, type FindSession } from './find-session.js';
import type { DeviceSecurity } from './link-client.js';

/**
 * IDX-1356: the phone half of the find pairing (the iPhone app uses it; tests run it against the real Mac code). One socket to the
 * Mac's sealed listener at `/v1/find`: the key exchange (the phone's name and device key bound into it), the code shown on the phone,
 * the hello signed by the device key, then the wait for the owner's pick on the Mac. Only then does the phone ask for its pairing.
 *
 * R4-2: the phone cannot tell a fake Mac on a first pairing, so it never gives one anything that works on the real Mac. No token is
 * ever sent (an earlier pairing is named by its device id plus a proof made with its sealed secret over this one exchange), the hello's
 * signature covers only this exchange, and the Mac's own proof back (`replacedProof`) is what tells the phone the old pairing really
 * was with this Mac (`replaceProven`); without it the app keeps the old entry.
 */

export type FindError = 'macClosed' | 'denied' | 'ignored' | 'busy' | 'limited' | 'expired' | 'failed' | 'full' | 'cancelled' | 'later' | 'qr';

export type FindPairResult =
  | { ok: true; token: string; deviceId: string; addresses: string[]; psk: string; room: string; findId?: string; stepUpMacId?: string; features?: string[]; replaceProven: boolean }
  | { ok: false; error: FindError };

type RawCtor = new (url: string) => RawSocket & { binaryType?: string };

/** `http://192.168.1.5:47626` -> `ws://192.168.1.5:47626/v1/find`. Null for anything that is not plain http. */
export function findSocketOf(origin: string): string | null {
  if (!origin.startsWith('http://')) return null;
  return `ws://${origin.slice('http://'.length).replace(/\/+$/, '')}${PHONE_FIND.path}`;
}

const ERRORS = new Set<string>(['macClosed', 'denied', 'ignored', 'busy', 'limited', 'expired', 'failed', 'full', 'later']);

export async function findPair(opts: {
  /** The Mac's sealed listener as found (`http://<ip>:<port>`). */
  origin: string;
  /** The Bonjour service type it was found under (bound into the exchange). */
  scope: string;
  name: string;
  appVersion: string;
  /** IDX-1373: what this phone is (model, iOS, channel, build), shown on the Mac. Inside the seal only. */
  device?: Record<string, unknown> | undefined;
  sec: DeviceSecurity;
  /** Called once the code is known: the phone shows it. */
  onCode: (code: string) => void;
  /** Called when the Mac put the prompt on screen. */
  onAsked?: () => void;
  /** This phone's earlier SEALED pairing with this Mac: its device id and sealed secret. Only a proof over this exchange is sent. */
  replaces?: { deviceId: string; psk: string } | undefined;
  /** Set to cancel (the person tapped Cancel): the socket closes, the Mac's prompt goes away. */
  cancel?: { current: boolean; close?: () => void };
  Ws?: RawCtor;
}): Promise<FindPairResult> {
  // Round 6: pairing a new phone by finding does not ship. Nothing is opened, nothing is sent: pair by QR.
  if (!findPairingOn()) return { ok: false, error: 'qr' };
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
    const started = startFindPhone({ scope: opts.scope, ident: findIdent(stepUpKey, opts.name), random: (n) => opts.sec.random(n) });
    session = started.session;
    send(started.commit);
    const keys = await next(PHONE_FIND.handshakeMs);
    if (!keys) return { ok: false, error: errorOf(null) };
    const early = readFindRefusal(keys);
    if (early) return { ok: false, error: early };
    const out = session.receive(keys);
    for (const r of out.reply) send(r);
    const code = session.code();
    if (!session.ready || !code) return { ok: false, error: 'failed' };
    const th = session.transcriptHash();
    if (!th) return { ok: false, error: 'failed' };
    opts.onCode(code);
    // Before the pick the Mac learns only what it shows plus the device key, which signs this one exchange (R4-3).
    let sig: Uint8Array;
    try { sig = await opts.sec.sign(findHelloMessage(th)); } catch { return { ok: false, error: 'failed' }; }
    sendJson({ t: 'hello', name: opts.name, stepUpKey, sig: b64urlEncode(sig), appVersion: opts.appVersion, protocol: PHONE_COMPAT.protocol, ...(opts.device ? { device: opts.device } : {}) });
    const asked = await readJson(PHONE_FIND.handshakeMs);
    if (!asked || asked.t !== 'asked') return { ok: false, error: errorOf(asked) };
    opts.onAsked?.();
    const answer = await readJson(PHONE_FIND.requestMs + PHONE_FIND.handshakeMs);
    if (!answer || answer.t !== 'allowed') return { ok: false, error: errorOf(answer) };
    const oldPsk = opts.replaces ? pskFromB64(opts.replaces.psk) : null;
    const replaces = opts.replaces && oldPsk ? { deviceId: opts.replaces.deviceId, proof: b64urlEncode(findProof(oldPsk, 'replace', th)) } : null;
    sendJson({ t: 'pair', ...(replaces ? { replaces } : {}), features: PHONE_COMPAT.features.map((f) => f.id) });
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
    // The Mac proves it held the old pairing's secret, over this exchange: only the real Mac can (a fake never had the secret).
    let replaceProven = false;
    if (oldPsk && typeof paired.replacedProof === 'string') {
      const want = b64urlEncode(findProof(oldPsk, 'replaced', th));
      replaceProven = want.length === paired.replacedProof.length && want === paired.replacedProof;
    }
    wipe(oldPsk);
    return {
      replaceProven,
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
