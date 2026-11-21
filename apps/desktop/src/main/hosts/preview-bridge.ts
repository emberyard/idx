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

function parseLane(pathname: string, lane: string): { port: number; rest: string } | null {
  const prefix = `/${lane}/`;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  const portText = slash === -1 ? rest : rest.slice(0, slash);
  const tail = slash === -1 ? '/' : rest.slice(slash);
  if (!/^[0-9]+$/.test(portText)) return null;
  const port = Number(portText);
  if (port < 1 || port > 65535) return null;
  return { port, rest: tail.startsWith('/') ? tail : `/${tail}` };
}

/** Loopback bridge so a browser preview can open without the host token in the page URL. */
export function startPreviewBridge(upstream: { address: string; port: number; token: string }): Promise<PreviewBridge> {
  const lane = randomBytes(8).toString('hex');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parsed = parseLane(url.pathname, lane);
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
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parsed = parseLane(url.pathname, lane);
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
        urlFor(targetPort: number) { return `http://127.0.0.1:${port}/${lane}/${targetPort}/`; },
        close: () => new Promise((done) => { server.close(() => done()); }),
      });
    });
  });
}
