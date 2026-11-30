import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { proxyHttp, proxyUpgrade } from '@idx/protocol/preview-proxy';

export interface PreviewBridge {
  /** Kept for callers that log it; each preview has its own listener port (see urlFor). */
  port: number;
  /** Page URL on this Mac, on a listener of its own (one origin per previewed port). The host token is not in it. */
  urlFor(targetPort: number): Promise<string>;
  close(): Promise<void>;
}

/** The lane token is per previewed port: a page opened for port A holds A's token only, so it cannot name B. */
function parseLane(pathname: string, lanes: Map<string, number>): { port: number; rest: string } | null {
  const m = /^\/([0-9a-f]+)\/(.*)$/s.exec(pathname);
  if (!m) return null;
  const allowed = lanes.get(m[1]!);
  if (allowed === undefined) return null;
  const rest = m[2]!;
  const slash = rest.indexOf('/');
  const portText = slash === -1 ? rest : rest.slice(0, slash);
  const tail = slash === -1 ? '/' : rest.slice(slash);
  if (!/^[0-9]+$/.test(portText)) return null;
  const port = Number(portText);
  if (port !== allowed) return null;
  return { port, rest: tail.startsWith('/') ? tail : `/${tail}` };
}

interface Lane { server: http.Server; sockets: Set<Duplex>; url: string }

/**
 * Loopback bridge so a browser preview can open without the host token in the page URL.
 * Each previewed port gets its OWN listener, so each preview is its own browser origin
 * (127.0.0.1:<own port>): storage, cookies and service workers of one preview are never
 * shared with another (IDX-1420). The lane token in the path still proves the page was
 * opened by IDX, not guessed by another local process.
 */
export function startPreviewBridge(upstream: { address: string; port: number; token: string }): Promise<PreviewBridge> {
  const listeners = new Map<number, Promise<Lane>>();

  const listen = (targetPort: number): Promise<Lane> => {
    const sockets = new Set<Duplex>();
    const token = randomBytes(8).toString('hex');
    const lanes = new Map<string, number>([[token, targetPort]]);
    const server = http.createServer((req, res) => {
      let url: URL;
      try { url = new URL(req.url ?? '/', 'http://127.0.0.1'); } catch {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Bad request');
        return;
      }
      const parsed = parseLane(url.pathname, lanes);
      if (!parsed) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const path = `${REMOTE_HOST.previewPrefix}${parsed.port}${parsed.rest}${url.search}`;
      proxyHttp(req, res, {
        host: upstream.address,
        port: upstream.port,
        path,
        headers: { authorization: `Bearer ${upstream.token}` },
      });
    });
    // Upgraded (WebSocket) sockets leave the server's own bookkeeping; track every socket so close() ends them.
    server.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
    server.on('upgrade', (req, socket, head) => {
      let url: URL;
      try { url = new URL(req.url ?? '/', 'http://127.0.0.1'); } catch { socket.destroy(); return; }
      const parsed = parseLane(url.pathname, lanes);
      if (!parsed) { socket.destroy(); return; }
      const path = `${REMOTE_HOST.previewPrefix}${parsed.port}${parsed.rest}${url.search}`;
      proxyUpgrade(req, socket as Duplex, head, {
        host: upstream.address,
        port: upstream.port,
        path,
        headers: { authorization: `Bearer ${upstream.token}` },
      });
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve({ server, sockets, url: `http://127.0.0.1:${port}/${token}/${targetPort}/` });
      });
    });
  };

  const bridge: PreviewBridge = {
    port: 0,
    async urlFor(targetPort: number) {
      let entry = listeners.get(targetPort);
      if (!entry) {
        entry = listen(targetPort);
        listeners.set(targetPort, entry);
        entry.catch(() => listeners.delete(targetPort));
      }
      return (await entry).url;
    },
    async close() {
      const all = [...listeners.values()];
      listeners.clear();
      await Promise.all(all.map(async (p) => {
        const lane = await p.catch(() => null);
        if (!lane) return;
        const { server, sockets } = lane;
        await new Promise<void>((done) => { server.close(() => done()); for (const socket of sockets) socket.destroy(); });
      }));
    },
  };
  return Promise.resolve(bridge);
}
