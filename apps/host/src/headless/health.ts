import http from 'node:http';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { healthOk } from '@idx/protocol/remote-host';

/** GET /health. The body never includes the connection token. Exit 0 only when `ok` is true. */
export function checkHealth(address: string, port: number, timeoutMs: number = REMOTE_HOST.healthTimeoutMs): Promise<{ ok: boolean; body: string }> {
  return new Promise((resolve) => {
    const req = http.request({ hostname: address, port, path: REMOTE_HOST.healthPath, method: 'GET', timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const ok = res.statusCode === 200 && healthOk(body);
        resolve({ ok, body: body.endsWith('\n') ? body : `${body}\n` });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, body: `${JSON.stringify({ ok: false, error: REMOTE_HOST.copy.healthDown })}\n` }); });
    req.on('error', () => resolve({ ok: false, body: `${JSON.stringify({ ok: false, error: REMOTE_HOST.copy.healthDown })}\n` }));
    req.end();
  });
}
