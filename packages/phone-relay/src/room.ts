import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { KIND_CLOSE, KIND_DATA, KIND_HELLO, KIND_OPEN, decodeRelay, encodeRelay } from './frame.js';

/** One side of a room. `send` writes one routing frame. `close` drops the socket. */
export interface Peer {
  send(frame: Uint8Array): void;
  close(): void;
}

export type JoinResult = 'ok' | 'full' | 'limited' | 'bad-room';

export interface RoomOptions {
  now?: () => number;
  maxPhones?: number;
  maxFrame?: number;
  framesPerSec?: number;
  burst?: number;
  connectsPerIp?: number;
  connectWindowMs?: number;
  pendingFrames?: number;
  /** Opaque payload bytes as they are forwarded. Tests use this to show the plaintext is absent. */
  onPayload?: (payload: Uint8Array) => void;
}

class Bucket {
  private tokens: number;
  private at: number;
  constructor(private readonly burst: number, private readonly perSec: number, private readonly now: () => number) {
    this.tokens = burst;
    this.at = now();
  }
  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.at) / 1000) * this.perSec);
    this.at = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

interface PhoneConn {
  id: bigint;
  peer: Peer;
  bucket: Bucket;
  pending: Uint8Array[];
}

interface Room {
  host: { peer: Peer; bucket: Bucket } | null;
  phones: Map<bigint, PhoneConn>;
  byPeer: Map<Peer, bigint>;
  nextId: bigint;
}

/**
 * Pairs one Mac socket with phone sockets in a room and forwards opaque frames.
 * The only bytes it understands are the 10-byte header. No accounts, nothing stored.
 */
export class RoomTable {
  private readonly rooms = new Map<string, Room>();
  private readonly hits = new Map<string, number[]>();
  private readonly now: () => number;
  private readonly maxPhones: number;
  private readonly maxFrame: number;
  private readonly perSec: number;
  private readonly burst: number;
  private readonly connectsPerIp: number;
  private readonly connectWindowMs: number;
  private readonly pendingFrames: number;
  private readonly onPayload: ((payload: Uint8Array) => void) | undefined;

  constructor(opts: RoomOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.maxPhones = opts.maxPhones ?? PHONE_RELAY.maxPhones;
    this.maxFrame = opts.maxFrame ?? PHONE_RELAY.maxFrame;
    this.perSec = opts.framesPerSec ?? PHONE_RELAY.framesPerSec;
    this.burst = opts.burst ?? PHONE_RELAY.frameBurst;
    this.connectsPerIp = opts.connectsPerIp ?? PHONE_RELAY.connectsPerIp;
    this.connectWindowMs = opts.connectWindowMs ?? PHONE_RELAY.connectWindowMs;
    this.pendingFrames = opts.pendingFrames ?? PHONE_RELAY.pendingFrames;
    this.onPayload = opts.onPayload;
  }

  join(roomId: string, role: 'host' | 'phone', peer: Peer, ip = 'unknown'): JoinResult {
    if (!PHONE_RELAY.roomRe.test(roomId)) return 'bad-room';
    if (!this.allowIp(ip)) return 'limited';
    const room = this.room(roomId);
    if (role === 'host') {
      this.replaceHost(room, peer);
      return 'ok';
    }
    if (room.phones.size >= this.maxPhones) return 'full';
    const id = room.nextId++;
    const conn: PhoneConn = { id, peer, bucket: new Bucket(this.burst, this.perSec, this.now), pending: [] };
    room.phones.set(id, conn);
    room.byPeer.set(peer, id);
    peer.send(encodeRelay(KIND_HELLO, id, new Uint8Array()));
    if (room.host) room.host.peer.send(encodeRelay(KIND_OPEN, id, new Uint8Array()));
    return 'ok';
  }

  leave(roomId: string, peer: Peer): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.host?.peer === peer) {
      room.host = null;
      this.dropPhones(room);
    } else {
      const id = room.byPeer.get(peer);
      if (id === undefined) return;
      room.byPeer.delete(peer);
      room.phones.delete(id);
      room.host?.peer.send(encodeRelay(KIND_CLOSE, id, new Uint8Array()));
    }
    if (!room.host && room.phones.size === 0) this.rooms.delete(roomId);
  }

  inbound(roomId: string, peer: Peer, frame: Uint8Array): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (frame.length > this.maxFrame) { peer.close(); return; }
    const decoded = decodeRelay(frame);
    if (!decoded) { peer.close(); return; }
    const isHost = room.host?.peer === peer;
    const phoneId = room.byPeer.get(peer);
    const phone = phoneId === undefined ? undefined : room.phones.get(phoneId);
    if (!isHost && !phone) return;
    const bucket = isHost ? room.host!.bucket : phone!.bucket;
    if (!bucket.take()) { peer.close(); return; }
    if (decoded.kind === KIND_CLOSE && isHost) {
      const target = room.phones.get(decoded.conn);
      if (!target) return;
      room.phones.delete(decoded.conn);
      room.byPeer.delete(target.peer);
      target.peer.close();
      return;
    }
    if (decoded.kind !== KIND_DATA) { peer.close(); return; }
    this.onPayload?.(decoded.payload);
    if (isHost) {
      const target = room.phones.get(decoded.conn);
      if (!target) return;
      target.peer.send(encodeRelay(KIND_DATA, decoded.conn, decoded.payload));
      return;
    }
    const forward = encodeRelay(KIND_DATA, phone!.id, decoded.payload);
    if (room.host) room.host.peer.send(forward);
    else if (phone!.pending.length < this.pendingFrames) phone!.pending.push(forward);
  }

  private room(id: string): Room {
    let room = this.rooms.get(id);
    if (!room) {
      room = { host: null, phones: new Map(), byPeer: new Map(), nextId: 1n };
      this.rooms.set(id, room);
    }
    return room;
  }

  private replaceHost(room: Room, peer: Peer): void {
    if (room.host) {
      const old = room.host.peer;
      room.host = null;
      old.close();
      this.dropPhones(room);
    }
    const host = { peer, bucket: new Bucket(this.burst, this.perSec, this.now) };
    room.host = host;
    for (const conn of room.phones.values()) {
      peer.send(encodeRelay(KIND_OPEN, conn.id, new Uint8Array()));
      for (const frame of conn.pending.splice(0)) peer.send(frame);
    }
  }

  private dropPhones(room: Room): void {
    for (const conn of [...room.phones.values()]) {
      room.phones.delete(conn.id);
      room.byPeer.delete(conn.peer);
      conn.peer.close();
    }
  }

  private allowIp(ip: string): boolean {
    const now = this.now();
    const list = (this.hits.get(ip) ?? []).filter((t) => now - t < this.connectWindowMs);
    if (list.length >= this.connectsPerIp) {
      this.hits.set(ip, list);
      return false;
    }
    list.push(now);
    this.hits.set(ip, list);
    return true;
  }
}
