import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { RoomTable, type Peer } from './room.js';

/**
 * The same room, shaped for a Cloudflare Durable Object. Not deployed.
 * The connect limit here is per room: each room is its own object, so it is weaker than the Node process, which counts one address across every room.
 * Sockets are not hibernated. Nothing is written to storage.
 */
export class PhoneRoom {
  private readonly table = new RoomTable();

  constructor(_state: DurableObjectState, _env: unknown) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const m = PHONE_RELAY.route.exec(url.pathname);
    if (!m) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('expected websocket', { status: 426 });
    const roomId = m[1]!;
    const role = m[2] === 'host' ? 'host' : 'phone';
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    let gone = false;
    let peer!: Peer;
    const close = (): void => {
      if (gone) return;
      gone = true;
      try { server.close(1000, 'bye'); } catch { /* closed */ }
      this.table.leave(roomId, peer);
    };
    peer = {
      send(frame) { try { server.send(frame); } catch { /* closed */ } },
      close,
    };
    const joined = this.table.join(roomId, role, peer, ip);
    if (joined !== 'ok') {
      try { server.close(1008, joined); } catch { /* closed */ }
      return new Response(null, { status: 101, webSocket: client });
    }
    server.addEventListener('message', (ev: MessageEvent) => {
      const bytes = eventBytes(ev.data);
      if (!bytes) { peer.close(); return; }
      this.table.inbound(roomId, peer, bytes);
    });
    server.addEventListener('close', () => { if (!gone) { gone = true; this.table.leave(roomId, peer); } });
    server.addEventListener('error', () => peer.close());
    return new Response(null, { status: 101, webSocket: client });
  }
}

function eventBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

interface Env { PHONE_ROOM: DurableObjectNamespace }

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === PHONE_RELAY.healthPath) {
      return Response.json({ ok: true, service: PHONE_RELAY.service });
    }
    const m = PHONE_RELAY.route.exec(url.pathname);
    if (!m) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('expected websocket', { status: 426 });
    const stub = env.PHONE_ROOM.get(env.PHONE_ROOM.idFromName(m[1]!));
    return stub.fetch(request);
  },
};
