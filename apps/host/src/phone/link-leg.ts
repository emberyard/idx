import { cleanDeviceInfo } from '@idx/protocol/config-phone-native';
import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { isVersionString, type ProtocolRange } from '@idx/protocol/config-compat';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { b64urlEncode, decodeRelay, encodeRelay, KIND_CLOSE, KIND_DATA, KIND_HELLO, startHostSession, type RelaySession } from '@idx/phone-relay';
import type { PhoneLink } from './phone-link.js';
import type { PairingCodes } from './pairing.js';
import type { PhoneStore, StoredDevice } from './phone-store.js';

export interface LinkLegDeps {
  store: PhoneStore;
  pairing: PairingCodes;
  now: () => number;
  /** The socket's own address (pairing rate limits). */
  clientAddress: string;
  /** What this Mac is (version, protocol, features), for the pairing reply. */
  capabilities: () => Record<string, unknown>;
  addresses: () => string[];
  stepUpMacId: () => string;
  /** IDX-1335: the step-up key check (P-256 SEC1, base64). */
  validKey: (key: unknown) => key is string;
  /** Whether a token is still usable (the gateway's idle rule). */
  fresh: (device: StoredDevice) => boolean;
  /** Hands the proven phone to the gateway's normal phone API. False = gone or too many sockets. */
  adopt: (link: PhoneLink, device: StoredDevice) => boolean;
  /** A new sealed pairing of the same phone replaced this device (at its first sealed session): it ends now (sockets, token, key, secret). */
  replaced: (deviceId: string) => void;
  /** IDX-1365: a pairing inside the seal was refused, and why (shown on the Mac; the phone gets its own error as before). */
  refused?: ((reason: 'wrong' | 'expired' | 'limited' | 'full' | 'failed') => void) | undefined;
  log: (message: string) => void;
  onChange: () => void;
}

const CONN = BigInt(PHONE_LINK.conn);

/**
 * IDX-1347: one phone socket on the sealed home Wi-Fi path. The Mac plays the relay's part itself (it announces the one leg), then runs
 * the same host session the relay legs use: a phone proves it holds its secret, then pairs (with the QR's one-time secret and the code)
 * or shows its token, all inside the seal. Only then is it handed to the gateway, which serves the normal phone API on it. A wrong
 * secret, a replayed or changed frame, or a slow handshake closes the socket; nothing is answered in the clear.
 */
export function startLinkLeg(ws: WebSocket, deps: LinkLegDeps): void {
  // Sealed pairings whose phone never kept them (the last pairing message was lost) are cleared before anything else.
  if (deps.store.dropUnproven(deps.now(), PHONE_LINK.firstAuthMs).length > 0) deps.onChange();
  const session: RelaySession = startHostSession({ roomId: deps.store.linkRoom(), lookup: (keyId) => deps.store.linkPskForKey(keyId, deps.now()) });
  let phase: 'seal' | 'rotate' | 'live' | 'ended' = 'seal';
  let deviceId: string | null = null;
  let committed = false;
  let rotated: string | null = null;
  let rpcCb: ((text: string) => void) | null = null;
  let closeCb: (() => void) | null = null;
  let pongCb: (() => void) | null = null;

  const sendFrame = (payload: Uint8Array, kind = KIND_DATA): void => {
    if (ws.readyState === 1) ws.send(encodeRelay(kind, CONN, payload));
  };
  const reply = (value: unknown): void => {
    try { sendFrame(session.send(new TextEncoder().encode(JSON.stringify(value)))); } catch { end(); }
  };
  const end = (): void => {
    if (phase === 'ended') return;
    const wasLive = phase === 'live';
    phase = 'ended';
    clearTimeout(timer);
    // A pairing that never finished (the phone left before taking its secret) is undone, as on the relay.
    if (!committed && deviceId) {
      deps.store.remove(deviceId);
      deps.onChange();
    }
    session.wipe();
    if (wasLive) { try { closeCb?.(); } catch { /* gateway already closed */ } }
    try { ws.close(); } catch { /* already closed */ }
  };
  const timer = setTimeout(() => { if (phase !== 'live') end(); }, PHONE_LINK.handshakeMs);
  timer.unref?.();

  const link: PhoneLink = {
    get readyState() { return phase === 'ended' ? 3 : phase === 'live' ? 1 : 0; },
    maxBytes: PHONE_RELAY.maxPlain,
    send(data) {
      if (phase !== 'live') return;
      try { sendFrame(session.send(new TextEncoder().encode(data))); } catch { end(); }
    },
    close: () => end(),
    terminate: () => end(),
    ping: () => { try { ws.ping(); } catch { /* closed */ } },
    onMessage: (cb) => { rpcCb = cb; },
    onPong: (cb) => { pongCb = cb; },
    onClose: (cb) => { closeCb = cb; },
    onError: () => { /* the socket's close is the signal */ },
  };
  ws.on('pong', () => pongCb?.());

  /** Only the current, unexpired QR secret pairs: never a paired phone's, never a removed phone's (that one only learns it was removed). */
  const usedPending = (): boolean => deps.store.isPendingKey(session.acceptedKeyId(), deps.now());

  const goLive = (device: StoredDevice): void => {
    phase = 'live';
    clearTimeout(timer);
    if (!deps.adopt(link, device)) end();
  };

  const onPair = (body: Record<string, unknown>): void => {
    // The QR's one-time secret is no longer the pending one: that QR was closed, replaced or ran out (the Mac says "expired").
    if (!usedPending()) { deps.refused?.('expired'); reply({ t: 'error', error: 'failed' }); return end(); }
    const code = typeof body.code === 'string' ? body.code : '';
    const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, PHONE_REMOTE.pairing.deviceNameMaxChars) || PHONE_REMOTE.pairPage.defaultName;
    const result = deps.pairing.consume(code, deps.clientAddress);
    if (result !== 'ok') {
      deps.log(`phone pairing refused (${result}, sealed)`);
      deps.refused?.(result);
      if (result === 'limited' || deps.pairing.locked()) deps.onChange();
      reply({ t: 'error', error: result });
      return end();
    }
    const stepUpKey = deps.validKey(body.stepUpKey) ? body.stepUpKey : undefined;
    // Pairing the same phone again: it names its old pairing and proves it with the old token. That pairing ends when this one first
    // opens a sealed session (so a lost last message never leaves the phone with neither).
    const old = body.replaces as { deviceId?: unknown; token?: unknown } | undefined;
    const oldDevice = old && typeof old.token === 'string' ? deps.store.find(old.token) : null;
    const replaces = oldDevice && oldDevice.id === old?.deviceId ? oldDevice.id : null;
    // The token is born inside the seal, so it is only ever accepted inside it, over https or the relay.
    const added = deps.store.add(name, deps.now(), stepUpKey, { sealed: true });
    if (!added) { deps.refused?.('full'); reply({ t: 'error', error: 'full' }); return end(); }
    deviceId = added.device.id;
    if (replaces) deps.store.setReplaces(deviceId, replaces);
    const version = isVersionString(body.appVersion) ? body.appVersion : undefined;
    const protocol = protocolOf(body.protocol);
    const told = cleanDeviceInfo(body.device);
    if (version || protocol || told) deps.store.setApp(added.device.id, { ...(version ? { version } : {}), ...(protocol ? { protocol } : {}), ...(told ? { device: told } : {}) });
    deps.store.touch(added.device.id, deps.now(), 'lan');
    reply({ t: 'paired', ok: true, token: added.token, deviceId: added.device.id, addresses: deps.addresses(), findId: deps.store.findId(), ...(stepUpKey ? { stepUp: { macId: deps.stepUpMacId() } } : {}), ...deps.capabilities() });
    const secret = randomBytes(PHONE_RELAY.pskBytes);
    rotated = b64urlEncode(secret);
    secret.fill(0);
    phase = 'rotate';
    reply({ t: 'rotate', psk: rotated });
  };

  const onRotated = (): void => {
    if (phase !== 'rotate' || !deviceId || !rotated) return end();
    // Kept sealed with the Mac's secrets key; when that cannot be done now, nothing is kept and the pairing is undone.
    if (!deps.store.bindLink(deviceId, rotated, session.acceptedKeyId())) { rotated = null; reply({ t: 'error', error: 'failed' }); return end(); }
    committed = true;
    rotated = null;
    deps.log('phone paired (sealed home Wi-Fi)');
    deps.onChange();
    // The phone saves its pairing only after this: a lost `rotated` never leaves it holding a pairing the Mac undid. It then opens a
    // sealed session with the new secret and token; that first session is what ends any pairing this one replaces.
    reply({ t: 'ready' });
    end();
  };

  const onAuth = (body: Record<string, unknown>): void => {
    const token = typeof body.token === 'string' ? body.token : '';
    const found = deps.store.find(token);
    const keyId = session.acceptedKeyId();
    // Both halves of the sealed pairing: the secret that opened this session and the token born with it, of the same phone. One phone's
    // secret never carries another phone's token, and a token from a plain pairing never rides a seal. A removed phone's secret still
    // opens the seal (owner null), so the answer below tells it, authentically, that it is no longer paired.
    const owner = keyId ? deps.store.linkDeviceForKey(keyId) : null;
    const device = found && owner === found.id && found.tokenSealed === true && deps.fresh(found) ? found : null;
    if (!device) { reply({ t: 'error', error: 'unauthorized' }); return end(); }
    deviceId = device.id;
    committed = true;
    deps.store.markLinkProven(device.id, deps.now());
    const old = deps.store.takeReplaces(device.id, deps.now());
    if (old && old !== device.id) deps.replaced(old);
    deps.onChange();
    reply({ t: 'authed' });
    goLive(device);
  };

  const onPlain = (bytes: Uint8Array): void => {
    const raw = new TextDecoder().decode(bytes);
    if (phase === 'live') { rpcCb?.(raw); return; }
    let value: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
    } catch { value = null; }
    if (!value) return end();
    if (phase === 'seal' && value.t === 'pair') return onPair(value);
    if (phase === 'seal' && value.t === 'auth') return onAuth(value);
    if (phase === 'rotate' && value.t === 'rotated') return onRotated();
    end();
  };

  ws.on('message', (data, isBinary) => {
    if (phase === 'ended') return;
    if (!isBinary) return end();
    const bytes = Buffer.isBuffer(data) ? new Uint8Array(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    const frame = bytes ? decodeRelay(bytes) : null;
    if (!frame || frame.conn !== CONN) return end();
    if (frame.kind === KIND_CLOSE) return end();
    if (frame.kind !== KIND_DATA) return end();
    let out: { reply: Uint8Array[]; messages: Uint8Array[] };
    try { out = session.receive(frame.payload); } catch { return end(); }
    for (const r of out.reply) sendFrame(r);
    for (const m of out.messages) { onPlain(m); if ((phase as string) === 'ended') return; }
  });
  ws.on('close', () => end());
  ws.on('error', () => end());
  // The Mac announces the one leg, as the relay does when a phone joins a room.
  sendFrame(new Uint8Array(), KIND_HELLO);
}

function protocolOf(v: unknown): ProtocolRange | undefined {
  const r = v as { current?: unknown; min?: unknown } | null;
  if (!r || !Number.isInteger(r.current) || !Number.isInteger(r.min)) return undefined;
  return { current: r.current as number, min: r.min as number };
}
