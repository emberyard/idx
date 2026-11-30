import { cleanDeviceInfo, type PhoneDeviceInfo } from '@idx/protocol/config-phone-native';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { isVersionString, type ProtocolRange } from '@idx/protocol/config-compat';
import { PHONE_FIND, findPairingOn } from '@idx/protocol/config-phone-find';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { b64urlEncode, findIdent, findProof, findRefusalFrame, startFindHost, verifyFindHello, type FindSession } from '@idx/phone-relay';
import type { FindRequests } from './find-requests.js';
import type { PhoneStore } from './phone-store.js';

export interface FindLegDeps {
  store: PhoneStore;
  requests: FindRequests;
  now: () => number;
  clientAddress: string;
  /** R4-13: the network this socket came in on (the 0.0.0.0 listener answers on every interface). */
  via: 'tailscale' | 'lan' | 'away' | 'relay';
  /** The Bonjour service type this Mac advertises (bound into the exchange, so a phone browsing another channel cannot pair here). */
  scope: string;
  capabilities: () => Record<string, unknown>;
  /** The addresses a sealed phone may use for this Mac (the sealed listener first). */
  addresses: () => string[];
  stepUpMacId: () => string;
  validKey: (key: unknown) => key is string;
  /** The Mac's secrets key is there (asked for and waited on briefly when it is not): a phone's secret can be kept sealed. */
  sealingReady: () => Promise<boolean>;
  log: (message: string) => void;
  onChange: () => void;
  /** R4-6: a phone was paired by finding (keeps the find listener on for this Mac from now on). */
  onFindPaired?: () => void;
  /** "Let a new phone pair by finding this Mac". Off (absent = off): every pairing request is answered "pair by QR", nothing charged. */
  pairAllowed?: () => boolean;
}

const sameB64 = (a: string, b: Uint8Array): boolean => {
  const x = Buffer.from(a, 'base64url');
  return x.length === b.length && timingSafeEqual(x, b);
};

/**
 * IDX-1356: one phone socket on `/v1/find`. The key exchange with its code (see `@idx/phone-relay` find-session), the phone's hello
 * (name and public device key), the prompt on the Mac, and only after the owner's Allow: a new sealed pairing made exactly as the QR's
 * sealed pairing makes it (token born inside, secret rotated, committed on `rotated`, `ready`). Before Allow the Mac sends nothing but
 * its half of the exchange and `asked`; a refusal says only why it ended. Anything unexpected closes the socket.
 */
export function startFindLeg(ws: WebSocket, deps: FindLegDeps): void {
  // Round 6 (R6-4): find pairing not shipped, or the owner's switch off: the first message gets "pair by QR" and the socket closes.
  // No key pair is made, nothing is parsed, charged, shown or stored.
  if (!findPairingOn() || deps.pairAllowed?.() !== true) {
    let done = false;
    const close = (): void => { if (done) return; done = true; try { ws.close(); } catch { /* closed */ } };
    const timer = setTimeout(close, PHONE_FIND.handshakeMs);
    timer.unref?.();
    ws.once('message', () => { clearTimeout(timer); if (ws.readyState === 1) ws.send(findRefusalFrame('qr')); close(); });
    ws.on('close', () => clearTimeout(timer));
    ws.on('error', () => clearTimeout(timer));
    return;
  }
  const session: FindSession = startFindHost({ scope: deps.scope });
  let phase: 'exchange' | 'hello' | 'asked' | 'allowed' | 'rotate' | 'ended' = 'exchange';
  let promptId: string | null = null;
  let deviceId: string | null = null;
  let committed = false;
  let rotated: string | null = null;
  let name: string = PHONE_REMOTE.pairPage.defaultName;
  let stepUpKey: string | null = null;
  let app: { version?: string; protocol?: ProtocolRange; device?: PhoneDeviceInfo } = {};
  let charged = false;
  let release: (() => void) | null = null;

  const sendRaw = (b: Uint8Array): void => { if (ws.readyState === 1) ws.send(b); };
  const reply = (value: unknown): void => {
    try { sendRaw(session.send(new TextEncoder().encode(JSON.stringify(value)))); } catch { end(); }
  };
  const end = (): void => {
    if (phase === 'ended') return;
    phase = 'ended';
    clearTimeout(timer);
    release?.();
    release = null;
    if (promptId) deps.requests.gone(promptId);
    if (!committed && deviceId) { deps.store.remove(deviceId); deps.onChange(); }
    session.wipe();
    try { ws.close(); } catch { /* closed */ }
  };
  const refuse = (error: string): void => { reply({ t: 'error', error }); end(); };
  let timer = setTimeout(() => end(), PHONE_FIND.handshakeMs);
  timer.unref?.();
  const rearm = (ms: number): void => { clearTimeout(timer); timer = setTimeout(() => end(), ms); timer.unref?.(); };

  const onHello = async (body: Record<string, unknown>): Promise<void> => {
    if (!deps.validKey(body.stepUpKey) || typeof body.name !== 'string' || typeof body.sig !== 'string') return refuse('failed');
    // R4-3: the hello proves it holds the device key it names (a signature over this one exchange), and the name and key are the ones
    // bound into the exchange's number. Nobody can spend another phone's limits or get it turned away by naming its public key.
    const th = session.transcriptHash();
    const ident = session.ident();
    const want = findIdent(body.stepUpKey, body.name);
    const bound = ident !== null && ident.length === want.length && timingSafeEqual(ident, want);
    const sig = Buffer.from(body.sig, 'base64url');
    if (!th || !bound || !verifyFindHello(Buffer.from(body.stepUpKey, 'base64'), new Uint8Array(sig), th)) return refuse('failed');
    stepUpKey = body.stepUpKey;
    name = body.name.trim().slice(0, PHONE_REMOTE.pairing.deviceNameMaxChars) || PHONE_REMOTE.pairPage.defaultName;
    const pr = body.protocol as { current?: unknown; min?: unknown } | null;
    app = {
      ...(isVersionString(body.appVersion) ? { version: body.appVersion } : {}),
      ...(pr && Number.isInteger(pr.current) && Number.isInteger(pr.min) ? { protocol: { current: pr.current as number, min: pr.min as number } } : {}),
      ...(cleanDeviceInfo(body.device) ? { device: cleanDeviceInfo(body.device)! } : {}),
    };
    const phoneId = createHash('sha256').update(stepUpKey, 'utf8').digest('hex').slice(0, 32);
    const code = session.code();
    if (!code) return refuse('failed');
    // A phone's secret is kept only sealed with the Mac's secrets key: without it, no prompt and no pairing (the QR way still works).
    if (!(await deps.sealingReady())) return refuse('failed');
    if (phase !== 'hello') return;
    const asked = deps.requests.ask({ name, code, phoneId, address: deps.clientAddress });
    if (!asked.ok) { deps.log(`phone find refused (${asked.error})`); return refuse(asked.error); }
    promptId = asked.id;
    phase = 'asked';
    clearTimeout(timer);
    reply({ t: 'asked', expiresAt: asked.expiresAt });
    const answer = await asked.answer;
    promptId = null;
    if (phase !== 'asked') return;
    if (answer === 'allow') {
      phase = 'allowed';
      rearm(PHONE_FIND.finishMs);
      deps.log('phone find allowed on the Mac');
      return reply({ t: 'allowed' });
    }
    if (answer === 'deny') return refuse('denied');
    if (answer === 'later') return refuse('later');
    if (answer === 'expired') return refuse('expired');
    end();
  };

  const onPair = (body: Record<string, unknown>): void => {
    if (!stepUpKey) return refuse('failed');
    // R4-2: pairing again names the earlier pairing by its device id and a proof with its sealed secret over this exchange (never a
    // token). Proven, it ends at this one's first sealed session (the QR's rule) and the Mac proves itself back with the same secret.
    const old = body.replaces as { deviceId?: unknown; proof?: unknown } | undefined;
    const th = session.transcriptHash();
    let replaces: string | null = null;
    let replacedProof: string | null = null;
    if (old && typeof old.deviceId === 'string' && typeof old.proof === 'string' && th) {
      const psk = deps.store.linkPskForDevice(old.deviceId, deps.now());
      if (psk) {
        if (sameB64(old.proof, findProof(psk, 'replace', th))) { replaces = old.deviceId; replacedProof = b64urlEncode(findProof(psk, 'replaced', th)); }
        psk.fill(0);
      }
    }
    const added = deps.store.add(name, deps.now(), stepUpKey, { sealed: true });
    if (!added) return refuse('full');
    deviceId = added.device.id;
    if (replaces) deps.store.setReplaces(deviceId, replaces);
    if (app.version || app.protocol || app.device) deps.store.setApp(deviceId, app);
    deps.store.touch(deviceId, deps.now(), deps.via);
    reply({
      t: 'paired', ok: true, token: added.token, deviceId, addresses: deps.addresses(), room: deps.store.linkRoom(), findId: deps.store.findId(),
      ...(replacedProof ? { replacedProof } : {}),
      stepUp: { macId: deps.stepUpMacId() }, ...deps.capabilities(),
    });
    const secret = randomBytes(PHONE_RELAY.pskBytes);
    rotated = b64urlEncode(secret);
    secret.fill(0);
    phase = 'rotate';
    reply({ t: 'rotate', psk: rotated });
  };

  const onRotated = (): void => {
    if (!deviceId || !rotated) return end();
    if (!deps.store.bindLink(deviceId, rotated, null)) { rotated = null; return refuse('failed'); }
    committed = true;
    rotated = null;
    deps.onFindPaired?.();
    deps.log('phone paired (found on Wi-Fi, allowed on the Mac)');
    deps.onChange();
    reply({ t: 'ready' });
    end();
  };

  const onPlain = (bytes: Uint8Array): void => {
    let value: Record<string, unknown> | null = null;
    try {
      const v = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) value = v as Record<string, unknown>;
    } catch { value = null; }
    if (!value) return end();
    if (phase === 'hello' && value.t === 'hello') { void onHello(value).catch(() => end()); return; }
    if (phase === 'allowed' && value.t === 'pair') return onPair(value);
    if (phase === 'rotate' && value.t === 'rotated') return onRotated();
    end();
  };

  ws.on('message', (data, isBinary) => {
    if (phase === 'ended') return;
    if (!isBinary) return end();
    const bytes = Buffer.isBuffer(data) ? new Uint8Array(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    if (!bytes) return end();
    let out: { reply: Uint8Array[]; messages: Uint8Array[] };
    try { out = session.receive(bytes); } catch { return end(); }
    // R4-1: the Mac's half (KEYS) is what makes a number exist: charge the budget before sending it. R5-3: only after the first message
    // parsed as a well-formed commitment (junk ends here free); a well-formed exchange dropped after KEYS stays a spent try.
    if (!charged) {
      charged = true;
      const c = deps.requests.charge(deps.clientAddress);
      if (!c.ok) { deps.log(`phone find refused before the exchange (${c.error})`); sendRaw(findRefusalFrame(c.error)); return end(); }
      release = c.release;
    }
    for (const r of out.reply) sendRaw(r);
    if (phase === 'exchange' && session.ready) phase = 'hello';
    for (const m of out.messages) { onPlain(m); if ((phase as string) === 'ended') return; }
  });
  ws.on('close', () => end());
  ws.on('error', () => end());
}
