import http from 'node:http';
import { HOST_PROOF, newProofNonce, proofMatches } from '@idx/protocol/host-proof';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';

/**
 * IDX-1411: is the listener on `127.0.0.1:port` a host that holds `token`? Asks `/health?nonce=` and checks the HMAC answer. The token is
 * not sent. A port named only by host.json (which a process of the same user can write) cannot answer it, so the full token is not handed over.
 */
export function proveHost(port: number, token: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const nonce = newProofNonce();
    const req = http.request({ hostname: '127.0.0.1', port, path: `${REMOTE_HOST.healthPath}?${HOST_PROOF.param}=${nonce}`, method: 'GET', timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => { size += c.length; if (size > 65_536) { req.destroy(); resolve(false); } else chunks.push(c); });
      res.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          resolve(proofMatches(token, nonce, body[HOST_PROOF.field]));
        } catch { resolve(false); }
      });
      res.on('error', () => { resolve(false); });
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => { resolve(false); });
    req.end();
  });
}
