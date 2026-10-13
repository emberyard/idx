import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { request as requestTls } from 'node:https';
import { DEV_SERVER } from '@idx/protocol/config-desktop';

/** stdout of a command; '' (or null with `nullOnError`) on failure or timeout. lsof exits 1 when nothing matches. */
export function execText(file: string, args: string[], timeoutMs: number, nullOnError?: false): Promise<string>;
export function execText(file: string, args: string[], timeoutMs: number, nullOnError: true): Promise<string | null>;
export function execText(file: string, args: string[], timeoutMs: number, nullOnError = false): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: DEV_SERVER.execMaxBytes }, (err, stdout) => {
      if (err && nullOnError) resolve(null);
      else resolve(typeof stdout === 'string' ? stdout : '');
    });
  });
}

/**
 * The scheme localhost:<port> answers HTTP on, any status (404 / 405 still mean a web server): plain HTTP first, then
 * HTTPS (local dev certificates are self-signed, so the certificate is not checked: nothing is sent or trusted).
 */
export async function probeHttp(port: number, timeoutMs: number): Promise<'http' | 'https' | null> {
  const one = (host: string, tls: boolean): Promise<boolean> => new Promise((resolve) => {
    const opts = { host, port, method: 'HEAD', path: '/', timeout: timeoutMs, ...(tls ? { rejectUnauthorized: false } : {}) };
    const req = (tls ? requestTls : request)(opts, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end();
  });
  // Vite and friends may bind only ::1 or only 127.0.0.1.
  if (await one('127.0.0.1', false) || await one('::1', false)) return 'http';
  if (await one('127.0.0.1', true) || await one('::1', true)) return 'https';
  return null;
}

/** Trailing-edge debounce with an explicit flush (quit). */
export function debounced<T>(fn: (arg: T) => void, ms: number): ((arg: T) => void) & { flush(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: { arg: T } | null = null;
  const run = (): void => { timer = null; if (last) { const a = last.arg; last = null; fn(a); } };
  const call = (arg: T): void => {
    last = { arg };
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  return Object.assign(call, { flush: () => { if (timer) clearTimeout(timer); run(); } });
}
