import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * IDX-1411: proof that a listener on a port is the host that holds the full token, before the full token is sent to it.
 * `GET /health?nonce=<hex>` answers `proof = HMAC-SHA256(token, label + nonce + ':' + port + ':' + pid)`, where port is the port the host
 * really listens on and pid its own process id. The token itself never travels. A listener that only read host.json cannot compute it, and a
 * relay in front of the real host fails because the host signs its own port, not the relay's. Node only (the desktop's main process and the host).
 */
export const HOST_PROOF = { param: 'nonce', field: 'proof', label: 'idx-host-proof:v2:', nonceBytes: 16, noncePattern: /^[0-9a-f]{16,64}$/ } as const;

export function newProofNonce(): string { return randomBytes(HOST_PROOF.nonceBytes).toString('hex'); }

export function hostProof(token: string, nonce: string, port: number, pid: number): string {
  return createHmac('sha256', token).update(`${HOST_PROOF.label}${nonce}:${String(port)}:${String(pid)}`).digest('hex');
}

export function proofMatches(token: string, nonce: string, port: number, pid: number, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(hostProof(token, nonce, port, pid));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
