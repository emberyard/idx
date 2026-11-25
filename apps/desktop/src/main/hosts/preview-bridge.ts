import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { proxyHttp, proxyUpgrade } from '@idx/protocol/preview-proxy';

export interface PreviewBridge {
  port: number;
  /** Page URL on this Mac. The host token is not in it. */
  urlFor(targetPort: number): string;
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

/** Loopback bridge so a browser preview can open without the host token in the page URL. */
export function startPreviewBridge(upstream: { address: string; port: number; token: string }): Promise<PreviewBridge> {
  // token -> the one port it may reach; urlFor mints one token per port the owner opens.
  const lanes = new Map<string, number>();
  const tokenByPort = new Map<number, string>();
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
      resolve({
        port,
        urlFor(targetPort: number) {
          let token = tokenByPort.get(targetPort);
          if (!token) {
            token = randomBytes(8).toString('hex');
            tokenByPort.set(targetPort, token);
            lanes.set(token, targetPort);
          }
          return `http://127.0.0.1:${port}/${token}/${targetPort}/`;
        },
        close: () => new Promise((done) => { server.close(() => done()); }),
      });
    });
  });
}
