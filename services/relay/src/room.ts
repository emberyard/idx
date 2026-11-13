import { DurableObject } from 'cloudflare:workers';
import { b64d, b64e, ctEqual, sha256Hex, utf8 } from './bytes.js';
import { controlMessage, macAuthMessage } from './control-format.js';
import { formatLog, type LogLine } from './log.js';
import {
  CONNECT_WINDOW_MS,
  CONTROL_SKEW_MS,
  DEVICE_AUTH_MS,
  DEVICE_ID_RE,
  FRAME_WINDOW_MS,
  IP_RETENTION_MS,
  MAC_ID_RE,
  MAX_CONNECTS_PER_IP_PER_MIN,
  MAX_DEVICES,
  MAX_DEVICE_SOCKETS,
  MAX_FRAME_BYTES,
  MAX_FRAMES_PER_SEC,
  MAX_IP_RECORDS,
  MAX_MAC_SOCKETS,
  PAIR_ID_PREFIX,
  PAIR_TICKET_MS,
  TOKEN_HASH_RE,
} from './limits.js';
import type { RelayEnv } from './env.js';
import { ed25519Verify } from './verify.js';

interface Meta {
  pub: string;
  lastSeen: number;
  offlineSince: number | null;
}

interface IpRow { ip: string; at: number }
interface NonceRow { nonce: string; at: number }

interface Att {
  role: 'mac' | 'dev';
  authed: boolean;
  deviceId: string;
  nonceB64: string;
  windowStart: number;
  frames: number;
  /** When an unauthenticated device socket opened. 0 once it authenticates, and for a Mac socket. */
  openedAt: number;
}

function attOf(ws: WebSocket): Att | null {
  const v = ws.deserializeAttachment() as Att | null;
  if (!v || (v.role !== 'mac' && v.role !== 'dev')) return null;
  return v;
}

function putAtt(ws: WebSocket, att: Att): void {
  ws.serializeAttachment(att);
}

export class MacRoom extends DurableObject<RelayEnv> {
  /** In-memory copy of what was written to console. Lost on hibernation. Never persisted. */
  readonly lines: string[] = [];

  /**
   * Close timers for device sockets that have not sent an auth frame.
   * Hibernation drops these. `openedAt` and the Durable Object alarm do not.
   */
  /** Visible to the test subclass, which drops these to simulate hibernation. Not a public RPC. */
  protected readonly authTimers = new Map<WebSocket, ReturnType<typeof setTimeout>>();

  /** Wall clock. A test subclass overrides this. There is no setter on this class. */
  protected now(): number { return Date.now(); }

  private note(line: LogLine): void {
    const clean: LogLine = { event: line.event };
    if (line.status !== undefined) clean.status = line.status;
    if (line.reason !== undefined) clean.reason = line.reason;
    if (line.role !== undefined) clean.role = line.role;
    if (line.op !== undefined) clean.op = line.op;
    if (line.sockets !== undefined) clean.sockets = line.sockets;
    const text = formatLog(clean);
    this.lines.push(text);
    console.log(text);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const mac = url.pathname.match(/^\/v1\/(mac|dev)\/([^/]+)$/);
    if (!mac) return new Response('not found', { status: 404 });
    const role = mac[1] === 'mac' ? 'mac' : 'dev';
    const macId = decodeURIComponent(mac[2] ?? '');
    if (!MAC_ID_RE.test(macId)) return new Response('bad mac', { status: 400 });
    const known = await this.ctx.storage.get<string>('macId');
    if (known === undefined) await this.ctx.storage.put('macId', macId);
    else if (known !== macId) return new Response('mac mismatch', { status: 400 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('upgrade required', { status: 426 });

    const ip = request.headers.get('CF-Connecting-IP') ?? '0';
    const gate = await this.gateConnect(ip);
    if (gate) {
      this.note({ event: 'refuse', status: 429, reason: 'connect-rate', role });
      return new Response('too many connections', { status: 429 });
    }

    if (role === 'dev') return this.openDevice(request, macId);
    return this.openMac(macId);
  }

  private async gateConnect(ip: string): Promise<boolean> {
    const now = this.now();
    const rows = pruneIps((await this.ctx.storage.get<IpRow[]>('ips')) ?? [], now);
    const recent = rows.filter((r) => r.ip === ip && now - r.at < CONNECT_WINDOW_MS).length;
    if (recent >= MAX_CONNECTS_PER_IP_PER_MIN) {
      await this.ctx.storage.put('ips', rows);
      return true;
    }
    rows.push({ ip, at: now });
    await this.ctx.storage.put('ips', rows.slice(-MAX_IP_RECORDS));
    return false;
  }

  private openMac(macId: string): Response {
    const macs = this.ctx.getWebSockets('mac');
    const authed = macs.filter((s) => attOf(s)?.authed);
    // Only a signed-in Mac holds the single socket. A challenge that never
    // authenticates does not count, so it cannot lock the real Mac out.
    if (authed.length >= MAX_MAC_SOCKETS) {
      this.note({ event: 'refuse', status: 409, reason: 'mac-socket', role: 'mac' });
      return new Response('mac already connected', { status: 409 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, ['mac']);
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const nonceB64 = b64e(nonce);
    putAtt(server, { role: 'mac', authed: false, deviceId: '', nonceB64, windowStart: 0, frames: 0, openedAt: 0 });
    server.send(JSON.stringify({ type: 'challenge', nonce: nonceB64, macId }));
    this.note({ event: 'challenge', role: 'mac', sockets: this.ctx.getWebSockets().length });
    return new Response(null, { status: 101, webSocket: client });
  }

  private async openDevice(request: Request, macId: string): Promise<Response> {
    const url = new URL(request.url);
    // A token in the URL is logged by proxies. Refuse it. Never read it as a credential.
    if (url.searchParams.has('token') || url.searchParams.has('access_token')) {
      this.note({ event: 'refuse', status: 401, reason: 'query-token', role: 'dev' });
      return new Response('unauthorized', { status: 401 });
    }
    const header = request.headers.get('Authorization') ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    // A browser cannot set Authorization on a WebSocket. It connects, then sends
    // one auth frame. Until that frame the socket is unauthenticated. It still
    // counts toward the device cap. Flood limits apply to every message.
    if (bearer.length === 0) return this.openPendingDevice();
    return await this.acceptDevice(macId, bearer) ?? new Response('unauthorized', { status: 401 });
  }

  private async openPendingDevice(): Promise<Response> {
    if (this.ctx.getWebSockets('dev').length >= MAX_DEVICE_SOCKETS) {
      this.note({ event: 'refuse', status: 429, reason: 'device-sockets', role: 'dev' });
      return new Response('too many devices', { status: 429 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, ['dev']);
    const openedAt = this.now();
    putAtt(server, { role: 'dev', authed: false, deviceId: '', nonceB64: '', windowStart: 0, frames: 0, openedAt });
    const timer = setTimeout(() => {
      this.authTimers.delete(server);
      const att = attOf(server);
      if (att && !att.authed) this.fail(server, 401, 'auth-timeout');
    }, DEVICE_AUTH_MS);
    this.authTimers.set(server, timer);
    await this.armAuthDeadline(openedAt + DEVICE_AUTH_MS);
    this.note({ event: 'challenge', role: 'dev', sockets: this.ctx.getWebSockets().length });
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Soonest unauthenticated-device deadline. Replaces a later alarm. Keeps an earlier one. */
  private async armAuthDeadline(deadline: number): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null || deadline < existing) await this.ctx.storage.setAlarm(deadline);
  }

  /**
   * Hibernation drops `setTimeout`. This runs from storage, reads `openedAt`
   * on each socket, and closes any device that missed `DEVICE_AUTH_MS`.
   */
  async alarm(): Promise<void> {
    const now = this.now();
    let next: number | null = null;
    for (const sock of this.ctx.getWebSockets('dev')) {
      const att = attOf(sock);
      const openedAt = att?.openedAt ?? 0;
      if (!att || att.authed || openedAt <= 0) continue;
      const deadline = openedAt + DEVICE_AUTH_MS;
      if (now >= deadline) {
        this.clearAuthTimer(sock);
        this.fail(sock, 401, 'auth-timeout');
      } else if (next === null || deadline < next) next = deadline;
    }
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  private async rescheduleAuthAlarm(): Promise<void> {
    let next: number | null = null;
    for (const sock of this.ctx.getWebSockets('dev')) {
      const att = attOf(sock);
      const openedAt = att?.openedAt ?? 0;
      if (!att || att.authed || openedAt <= 0) continue;
      const deadline = openedAt + DEVICE_AUTH_MS;
      if (next === null || deadline < next) next = deadline;
    }
    if (next === null) {
      if (await this.ctx.storage.getAlarm() !== null) await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(next);
  }

  private clearAuthTimer(ws: WebSocket): void {
    const pending = this.authTimers.get(ws);
    if (pending !== undefined) clearTimeout(pending);
    this.authTimers.delete(ws);
  }

  private async acceptDevice(macId: string, token: string, ws?: WebSocket): Promise<Response | null> {
    if (token.length < 16 || token.length > 256) {
      if (ws) this.fail(ws, 401, 'no-token');
      else this.note({ event: 'refuse', status: 401, reason: 'no-token', role: 'dev' });
      return new Response('unauthorized', { status: 401 });
    }
    const hash = await sha256Hex(utf8(token));
    const deviceId = await this.findDevice(hash);
    if (!deviceId) {
      if (ws) this.fail(ws, 401, 'unknown-token');
      else this.note({ event: 'refuse', status: 401, reason: 'unknown-token', role: 'dev' });
      return new Response('unauthorized', { status: 401 });
    }
    // A socket that is already open has been counted. A new bearer connection has not.
    if (!ws && this.ctx.getWebSockets('dev').length >= MAX_DEVICE_SOCKETS) {
      this.note({ event: 'refuse', status: 429, reason: 'device-sockets', role: 'dev' });
      return new Response('too many devices', { status: 429 });
    }
    if (ws) {
      this.clearAuthTimer(ws);
      const prev = attOf(ws);
      putAtt(ws, { role: 'dev', authed: true, deviceId, nonceB64: '', windowStart: prev?.windowStart ?? 0, frames: prev?.frames ?? 0, openedAt: 0 });
      ws.send(JSON.stringify({ type: 'authed', deviceId, macId }));
      this.note({ event: 'authed', role: 'dev', sockets: this.ctx.getWebSockets().length });
      await this.rescheduleAuthAlarm();
      return null;
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, ['dev']);
    putAtt(server, { role: 'dev', authed: true, deviceId, nonceB64: '', windowStart: 0, frames: 0, openedAt: 0 });
    server.send(JSON.stringify({ type: 'authed', deviceId, macId }));
    this.note({ event: 'authed', role: 'dev', sockets: this.ctx.getWebSockets().length });
    return new Response(null, { status: 101, webSocket: client });
  }

  private async deviceAuth(ws: WebSocket, msg: Record<string, unknown>): Promise<void> {
    if (msg.type !== 'auth' || typeof msg.token !== 'string' || typeof msg.nonce !== 'string') {
      this.fail(ws, 401, 'auth-shape');
      return;
    }
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(msg.nonce)) {
      this.fail(ws, 401, 'auth-shape');
      return;
    }
    const openedAt = attOf(ws)?.openedAt ?? 0;
    // `setTimeout` is gone after hibernation. The attachment still has `openedAt`.
    if (openedAt <= 0 || this.now() - openedAt >= DEVICE_AUTH_MS) {
      this.fail(ws, 401, 'auth-timeout');
      return;
    }
    const id = await this.macIdOf();
    if (!id) {
      this.fail(ws, 401, 'auth-bytes');
      return;
    }
    // A wrong token must not burn a nonce. The nonce is spent only after the token matches.
    if (msg.token.length < 16 || msg.token.length > 256) {
      this.fail(ws, 401, 'no-token');
      return;
    }
    const hash = await sha256Hex(utf8(msg.token));
    const deviceId = await this.findDevice(hash);
    if (!deviceId) {
      this.fail(ws, 401, 'unknown-token');
      return;
    }
    if (!await this.takeNonce(msg.nonce)) {
      this.fail(ws, 401, 'auth-replay');
      return;
    }
    await this.acceptDevice(id, msg.token, ws);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') {
      this.fail(ws, 400, 'binary');
      return;
    }
    if (utf8(message).length > MAX_FRAME_BYTES) {
      this.fail(ws, 413, 'frame-size');
      return;
    }
    const att = attOf(ws);
    if (!att) {
      this.fail(ws, 401, 'no-session');
      return;
    }
    if (!this.allowFrame(ws, att)) return;
    let parsed: unknown;
    try { parsed = JSON.parse(message); }
    catch {
      this.fail(ws, 400, 'json');
      return;
    }
    if (!parsed || typeof parsed !== 'object') {
      this.fail(ws, 400, 'json');
      return;
    }
    const msg = parsed as Record<string, unknown>;
    if (att.role === 'mac' && !att.authed) {
      await this.macAuth(ws, att, msg);
      return;
    }
    if (att.role === 'dev' && !att.authed) {
      await this.deviceAuth(ws, msg);
      return;
    }
    if (att.role === 'dev' && att.deviceId.startsWith(PAIR_ID_PREFIX)) {
      if (!await this.pairingTicketOpen(att.deviceId)) {
        this.fail(ws, 4401, 'pair-expired');
        return;
      }
    }
    if (msg.type === 'status') {
      ws.send(JSON.stringify(await this.status()));
      return;
    }
    if (msg.type === 'control') {
      if (att.role !== 'mac') {
        this.note({ event: 'drop', reason: 'control-from-device', role: 'dev' });
        return;
      }
      await this.control(ws, msg);
      return;
    }
    if (msg.type === 'frame') {
      await this.route(att, msg);
      return;
    }
    this.note({ event: 'drop', reason: 'unknown-type', role: att.role });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.clearAuthTimer(ws);
    const att = attOf(ws);
    if (att?.role === 'dev' && !att.authed) await this.rescheduleAuthAlarm();
    if (att?.role === 'mac' && att.authed) {
      const still = this.ctx.getWebSockets('mac').some((s) => s !== ws && attOf(s)?.authed);
      if (!still) {
        const meta = await this.meta();
        if (meta) {
          meta.offlineSince = this.now();
          await this.ctx.storage.put('meta', meta);
        }
      }
    }
    this.note({ event: 'close', role: att?.role ?? 'unknown', sockets: this.ctx.getWebSockets().length });
  }

  private allowFrame(ws: WebSocket, att: Att): boolean {
    const now = this.now();
    if (att.windowStart === 0 || now - att.windowStart >= FRAME_WINDOW_MS) {
      att.windowStart = now;
      att.frames = 0;
    }
    att.frames += 1;
    putAtt(ws, att);
    if (att.frames > MAX_FRAMES_PER_SEC) {
      this.fail(ws, 429, 'frame-rate');
      return false;
    }
    return true;
  }

  private async macAuth(ws: WebSocket, att: Att, msg: Record<string, unknown>): Promise<void> {
    if (msg.type !== 'auth' || typeof msg.pub !== 'string' || typeof msg.sig !== 'string') {
      this.fail(ws, 401, 'auth-shape');
      return;
    }
    const pub = b64d(msg.pub);
    const sig = b64d(msg.sig);
    const nonce = b64d(att.nonceB64);
    const id = await this.macIdOf();
    if (!pub || !sig || !nonce || !id) {
      this.fail(ws, 401, 'auth-bytes');
      return;
    }
    const ok = await ed25519Verify(pub, sig, macAuthMessage(nonce, id));
    if (!ok) {
      this.fail(ws, 401, 'bad-signature');
      return;
    }
    const meta = await this.meta();
    if (meta && !ctEqual(meta.pub, msg.pub)) {
      this.fail(ws, 401, 'pinned-key');
      return;
    }
    const now = this.now();
    const next: Meta = { pub: msg.pub, lastSeen: now, offlineSince: null };
    await this.ctx.storage.put('meta', next);
    att.authed = true;
    att.nonceB64 = '';
    att.openedAt = 0;
    putAtt(ws, att);
    for (const other of this.ctx.getWebSockets('mac')) {
      if (other !== ws) this.fail(other, 409, 'replaced');
    }
    ws.send(JSON.stringify({ type: 'authed', macId: id }));
    this.note({ event: 'authed', role: 'mac' });
  }

  private async control(ws: WebSocket, msg: Record<string, unknown>): Promise<void> {
    const op = msg.op;
    if (op !== 'add' && op !== 'remove' && op !== 'drop' && op !== 'sleep' && op !== 'sweep') {
      this.sendErr(ws, 400, 'control-op');
      return;
    }
    const deviceId = typeof msg.deviceId === 'string' ? msg.deviceId : '';
    const tokenHash = typeof msg.tokenHash === 'string' ? msg.tokenHash : '';
    const nonce = typeof msg.nonce === 'string' ? msg.nonce : '';
    const sig = typeof msg.sig === 'string' ? msg.sig : '';
    const ts = typeof msg.ts === 'number' ? msg.ts : NaN;
    if (!nonce || !sig || !Number.isFinite(ts)) {
      this.sendErr(ws, 401, 'control-shape');
      return;
    }
    if (Math.abs(this.now() - ts) > CONTROL_SKEW_MS) {
      this.sendErr(ws, 401, 'control-skew');
      return;
    }
    const macId = await this.macIdOf();
    const meta = await this.meta();
    const pub = meta ? b64d(meta.pub) : null;
    const sigBytes = b64d(sig);
    if (!macId || !pub || !sigBytes) {
      this.sendErr(ws, 401, 'control-key');
      return;
    }
    const signed = controlMessage({ op, deviceId, tokenHash, macId, ts, nonce });
    if (!await ed25519Verify(pub, sigBytes, signed)) {
      this.sendErr(ws, 401, 'control-signature');
      return;
    }
    if (!await this.takeNonce(nonce)) {
      this.sendErr(ws, 401, 'control-replay');
      return;
    }
    if (op === 'add') await this.addDevice(ws, deviceId, tokenHash);
    else if (op === 'remove') await this.removeDevice(ws, deviceId);
    else if (op === 'drop') await this.dropAll(ws);
    else if (op === 'sweep') await this.sweepPairs(ws);
    else await this.sleep(ws);
  }

  private async addDevice(ws: WebSocket, deviceId: string, tokenHash: string): Promise<void> {
    if (!DEVICE_ID_RE.test(deviceId) || !TOKEN_HASH_RE.test(tokenHash)) {
      this.sendErr(ws, 400, 'device-shape');
      return;
    }
    const existing = await this.ctx.storage.get(`dev:${deviceId}`);
    const replacing = this.rowHash(existing, this.now()) !== null;
    if (!replacing) {
      const listed = await this.ctx.storage.list({ prefix: 'dev:' });
      let n = 0;
      for (const [key, value] of listed) {
        if (this.rowHash(value, this.now()) === null) {
          if (value !== undefined && typeof value === 'object') await this.ctx.storage.delete(key);
          continue;
        }
        n += 1;
      }
      if (n >= MAX_DEVICES) {
        this.sendErr(ws, 429, 'devices');
        return;
      }
    }
    // A pairing ticket dies with the QR. A paired phone has no expiry.
    const row = deviceId.startsWith(PAIR_ID_PREFIX)
      ? { h: tokenHash, exp: this.now() + PAIR_TICKET_MS }
      : tokenHash;
    await this.ctx.storage.put(`dev:${deviceId}`, row);
    this.note({ event: 'control', op: 'add', role: 'mac' });
    ws.send(JSON.stringify({ type: 'ok', op: 'add', deviceId }));
  }

  /** Drop every pairing-ticket row. The Mac sends this when it starts, so a crash cannot leave a ticket behind. */
  private async sweepPairs(ws: WebSocket): Promise<void> {
    const listed = await this.ctx.storage.list({ prefix: `dev:${PAIR_ID_PREFIX}` });
    for (const key of listed.keys()) await this.ctx.storage.delete(key);
    for (const sock of this.ctx.getWebSockets('dev')) {
      const id = attOf(sock)?.deviceId ?? '';
      if (id.startsWith(PAIR_ID_PREFIX)) this.fail(sock, 4401, 'removed');
    }
    this.note({ event: 'control', op: 'sweep', role: 'mac' });
    ws.send(JSON.stringify({ type: 'ok', op: 'sweep' }));
  }

  private async removeDevice(ws: WebSocket, deviceId: string): Promise<void> {
    if (!DEVICE_ID_RE.test(deviceId)) {
      this.sendErr(ws, 400, 'device-shape');
      return;
    }
    await this.ctx.storage.delete(`dev:${deviceId}`);
    for (const sock of this.ctx.getWebSockets('dev')) {
      if (attOf(sock)?.deviceId === deviceId) this.fail(sock, 4401, 'removed');
    }
    this.note({ event: 'control', op: 'remove', role: 'mac' });
    ws.send(JSON.stringify({ type: 'ok', op: 'remove', deviceId }));
  }

  private async dropAll(ws: WebSocket): Promise<void> {
    const listed = await this.ctx.storage.list({ prefix: 'dev:' });
    for (const key of listed.keys()) await this.ctx.storage.delete(key);
    for (const sock of this.ctx.getWebSockets('dev')) this.fail(sock, 4401, 'dropped');
    this.note({ event: 'control', op: 'drop', role: 'mac' });
    ws.send(JSON.stringify({ type: 'ok', op: 'drop' }));
  }

  private async sleep(ws: WebSocket): Promise<void> {
    const meta = await this.meta();
    if (meta) {
      meta.offlineSince = this.now();
      await this.ctx.storage.put('meta', meta);
    }
    this.note({ event: 'control', op: 'sleep', role: 'mac' });
    ws.send(JSON.stringify({ type: 'ok', op: 'sleep' }));
  }

  private async route(att: Att, msg: Record<string, unknown>): Promise<void> {
    const to = msg.to;
    const body = msg.body;
    // Body stays a string. It is not decoded, stored or logged.
    if (typeof to !== 'string' || typeof body !== 'string') {
      this.note({ event: 'drop', reason: 'frame-shape', role: att.role });
      return;
    }
    if (att.role === 'dev') {
      if (!att.authed) {
        this.note({ event: 'drop', reason: 'unauthed', role: 'dev' });
        return;
      }
      if (to !== 'mac') {
        this.note({ event: 'drop', reason: 'wrong-mac', role: 'dev' });
        return;
      }
      const macs = this.ctx.getWebSockets('mac').filter((s) => attOf(s)?.authed);
      const mac = macs[0];
      if (!mac) {
        this.note({ event: 'drop', reason: 'mac-offline', role: 'dev' });
        return;
      }
      mac.send(JSON.stringify({ type: 'frame', to: 'mac', from: att.deviceId, body }));
      this.note({ event: 'forward', role: 'dev' });
      return;
    }
    if (!DEVICE_ID_RE.test(to)) {
      this.note({ event: 'drop', reason: 'bad-device', role: 'mac' });
      return;
    }
    const known = await this.ctx.storage.get(`dev:${to}`);
    if (this.rowHash(known, this.now()) === null) {
      if (known !== undefined) await this.ctx.storage.delete(`dev:${to}`);
      this.note({ event: 'drop', reason: 'unknown-device', role: 'mac' });
      return;
    }
    let sent = 0;
    for (const sock of this.ctx.getWebSockets('dev')) {
      if (attOf(sock)?.deviceId === to) {
        sock.send(JSON.stringify({ type: 'frame', to, from: 'mac', body }));
        sent += 1;
      }
    }
    if (sent === 0) this.note({ event: 'drop', reason: 'device-offline', role: 'mac' });
    else this.note({ event: 'forward', role: 'mac', sockets: sent });
    const meta = await this.meta();
    if (meta) {
      meta.lastSeen = this.now();
      await this.ctx.storage.put('meta', meta);
    }
  }

  private async status(): Promise<{ type: 'status'; online: boolean; lastSeen: number | null; offlineSince: number | null }> {
    const meta = await this.meta();
    const live = this.ctx.getWebSockets('mac').some((s) => attOf(s)?.authed);
    const online = live && meta?.offlineSince == null;
    return { type: 'status', online, lastSeen: meta?.lastSeen ?? null, offlineSince: meta?.offlineSince ?? null };
  }

  /** A stored device row: a paired hash, or a pairing ticket `{ h, exp }`. Null when missing or expired. */
  private rowHash(value: unknown, now: number): string | null {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return null;
    const row = value as { h?: unknown; exp?: unknown };
    if (typeof row.h !== 'string') return null;
    if (typeof row.exp === 'number' && now >= row.exp) return null;
    return row.h;
  }

  /** False once a pairing ticket's row is missing or past `exp`. Deletes the expired row. */
  private async pairingTicketOpen(deviceId: string): Promise<boolean> {
    const row = await this.ctx.storage.get(`dev:${deviceId}`);
    if (this.rowHash(row, this.now()) !== null) return true;
    if (row !== undefined) await this.ctx.storage.delete(`dev:${deviceId}`);
    return false;
  }

  private async findDevice(hash: string): Promise<string | null> {
    const now = this.now();
    const listed = await this.ctx.storage.list({ prefix: 'dev:' });
    let found: string | null = null;
    for (const [key, value] of listed) {
      const live = this.rowHash(value, now);
      if (live === null) {
        if (value !== undefined && typeof value === 'object') await this.ctx.storage.delete(key);
        continue;
      }
      if (ctEqual(live, hash) && found === null) found = key.slice('dev:'.length);
    }
    return found;
  }

  private async takeNonce(nonce: string): Promise<boolean> {
    const now = this.now();
    const rows = ((await this.ctx.storage.get<NonceRow[]>('nonces')) ?? []).filter((r) => now - r.at < CONTROL_SKEW_MS);
    if (rows.some((r) => ctEqual(r.nonce, nonce))) {
      await this.ctx.storage.put('nonces', rows);
      return false;
    }
    rows.push({ nonce, at: now });
    await this.ctx.storage.put('nonces', rows);
    return true;
  }

  private async meta(): Promise<Meta | null> {
    return (await this.ctx.storage.get<Meta>('meta')) ?? null;
  }

  private async macIdOf(): Promise<string | null> {
    const stored = await this.ctx.storage.get<string>('macId');
    if (stored && MAC_ID_RE.test(stored)) return stored;
    const named = this.ctx.id.name;
    if (named && MAC_ID_RE.test(named)) return named;
    return null;
  }

  private fail(ws: WebSocket, status: number, reason: string): void {
    this.note({ event: 'refuse', status, reason, role: attOf(ws)?.role ?? 'unknown' });
    try { ws.send(JSON.stringify({ type: 'error', status, reason })); } catch { /* already closing */ }
    try { ws.close(4000 + (status % 1000), reason.slice(0, 80)); } catch { /* already closed */ }
  }

  private sendErr(ws: WebSocket, status: number, reason: string): void {
    this.note({ event: 'refuse', status, reason, role: 'mac' });
    try { ws.send(JSON.stringify({ type: 'error', status, reason })); } catch { /* closed */ }
  }
}

export function pruneIps(rows: readonly IpRow[], now: number): IpRow[] {
  return rows.filter((r) => now - r.at < IP_RETENTION_MS).slice(-MAX_IP_RECORDS);
}
