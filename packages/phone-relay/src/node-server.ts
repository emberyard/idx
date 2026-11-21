import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { RoomTable, type Peer } from './room.js';

export interface PhoneRelayServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export interface StartPhoneRelayOptions {
  host?: string;
  port?: number;
  now?: () => number;
  /** Forwarded payload bytes. The plaintext of a sealed frame is not in here. */
  onPayload?: (payload: Uint8Array) => void;
}

/**
 * The relay as a plain Node process. Binds to loopback unless `host` says otherwise.
 * Binary frames only. Text frames close the socket.
 */
export function startPhoneRelay(opts: StartPhoneRelayOptions = {}): Promise<PhoneRelayServer> {
  const host = opts.host ?? '127.0.0.1';
  const table = new RoomTable({ ...(opts.now ? { now: opts.now } : {}), ...(opts.onPayload ? { onPayload: opts.onPayload } : {}) });
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if ((req.method === 'GET' || req.method === 'HEAD') && path === PHONE_RELAY.healthPath) {
      const body = JSON.stringify({ ok: true, service: PHONE_RELAY.service });
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: PHONE_RELAY.maxFrame });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const m = PHONE_RELAY.route.exec(path);
    if (!m) {
      socket.destroy();
      return;
    }
    const roomId = m[1]!;
    const role = m[2] === 'host' ? 'host' : 'phone';
    const ip = req.socket.remoteAddress ?? 'unknown';
    wss.handleUpgrade(req, socket, head, (ws) => {
      let gone = false;
      const peer: Peer = {
        send(frame) {
          if (ws.readyState === ws.OPEN) ws.send(frame);
        },
        close() {
          if (gone) return;
          gone = true;
          try { ws.close(1000, 'bye'); } catch { /* already closing */ }
          table.leave(roomId, peer);
        },
      };
      const joined = table.join(roomId, role, peer, ip);
      if (joined !== 'ok') {
        try { ws.close(1008, joined); } catch { /* already closing */ }
        return;
      }
      const beat = setInterval(() => { if (ws.readyState === ws.OPEN) ws.ping(); }, PHONE_RELAY.pingMs);
      beat.unref?.();
      ws.on('message', (data, isBinary) => {
        if (!isBinary) { peer.close(); return; }
        const bytes = toBytes(data);
        if (!bytes) { peer.close(); return; }
        table.inbound(roomId, peer, bytes);
      });
      ws.on('close', () => { clearInterval(beat); if (!gone) { gone = true; table.leave(roomId, peer); } });
      ws.on('error', () => peer.close());
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, host, () => {
      server.off('error', reject);
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `ws://${host}:${port}`,
        port,
        close: () => new Promise<void>((ok) => {
          for (const client of wss.clients) (client as WebSocket).close();
          wss.close();
          server.close(() => ok());
        }),
      });
    });
  });
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}
