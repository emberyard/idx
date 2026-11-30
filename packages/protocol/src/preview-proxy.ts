/**
 * Forward one HTTP request or WebSocket upgrade to 127.0.0.1 only.
 * The host token is removed before the bytes reach the preview.
 */
import http from 'node:http';
import net from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { REMOTE_HOST } from './config-remote-host.js';

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'authorization', 'cookie', REMOTE_HOST.tokenHeader]);

export function previewHeaders(source: IncomingMessage['headers'], hostHeader: string, extra?: Record<string, string>): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || HOP.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  headers.host = hostHeader;
  if (extra) Object.assign(headers, extra);
  return headers;
}

export function proxyHttp(req: IncomingMessage, res: ServerResponse, target: { host: string; port: number; path: string; headers?: Record<string, string> }): void {
  const headers = previewHeaders(req.headers, `${target.host}:${target.port}`, target.headers);
  const upstream = http.request({
    hostname: target.host,
    port: target.port,
    method: req.method,
    path: target.path,
    headers,
    timeout: 30_000,
  }, (incoming) => {
    const out = { ...incoming.headers };
    delete out['service-worker-allowed']; // a previewed page may not widen a service worker's scope
    res.writeHead(incoming.statusCode ?? 502, out);
    incoming.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(REMOTE_HOST.copy.previewDown);
  });
  req.pipe(upstream);
}

export function proxyUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, target: { host: string; port: number; path: string; headers?: Record<string, string> }): void {
  const upstream = net.connect(target.port, target.host, () => {
    const headers = previewHeaders(req.headers, `${target.host}:${target.port}`, target.headers);
    // Upgrade and Connection are hop-by-hop for plain requests, but an upgrade must carry them
    // on, or the far side answers a plain GET and the WebSocket never opens (IDX-1420).
    const kind = typeof req.headers.upgrade === 'string' ? req.headers.upgrade.replace(/[\r\n]/g, '') : '';
    if (kind) { headers.connection = 'Upgrade'; headers.upgrade = kind; }
    let raw = `${req.method ?? 'GET'} ${target.path} HTTP/1.1\r\n`;
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      raw += `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}\r\n`;
    }
    raw += '\r\n';
    upstream.write(raw);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const drop = (): void => { socket.destroy(); upstream.destroy(); };
  upstream.on('error', drop);
  socket.on('error', drop);
}
