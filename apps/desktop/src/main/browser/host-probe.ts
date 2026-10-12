import { execFile } from 'node:child_process';
import { request } from 'node:http';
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

/** True when something on localhost:<port> answers HTTP at all (any status: 404 / 405 still mean a web server). */
export function probeHttp(port: number, timeoutMs: number): Promise<boolean> {
  const one = (host: string): Promise<boolean> => new Promise((resolve) => {
    const req = request({ host, port, method: 'HEAD', path: '/', timeout: timeoutMs }, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end();
  });
  // Vite and friends may bind only ::1 or only 127.0.0.1.
  return one('127.0.0.1').then((ok) => ok || one('::1'));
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
