import http from 'node:http';
import { HOST_PROOF, newProofNonce, proofMatches } from '@idx/protocol/host-proof';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';

/**
 * IDX-1411: is the listener on `127.0.0.1:port` the host process `pid` that holds `token`? Asks `/health?nonce=` and checks the HMAC answer,
 * which covers the nonce, the port and the pid: a relay to the real host answers with the real host's port and fails. The token is not sent.
 * `timeoutMs` is a hard total deadline for the whole exchange (a listener that drips bytes cannot hold it open).
 */
export function proveHost(port: number, pid: number, token: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const nonce = newProofNonce();
    let done = false;
    let req: http.ClientRequest | undefined;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(hard);
      req?.destroy();
      resolve(ok);
    };
    const hard = setTimeout(() => { finish(false); }, timeoutMs);
    req = http.request({ hostname: '127.0.0.1', port, path: `${REMOTE_HOST.healthPath}?${HOST_PROOF.param}=${nonce}`, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => { size += c.length; if (size > 65_536) finish(false); else chunks.push(c); });
      res.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          finish(proofMatches(token, nonce, port, pid, body[HOST_PROOF.field]));
        } catch { finish(false); }
      });
      res.on('error', () => { finish(false); });
    });
    req.on('error', () => { finish(false); });
    req.end();
  });
}
