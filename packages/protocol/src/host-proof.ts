import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * IDX-1411: proof that a listener on a port is the host that holds the full token, before the full token is sent to it.
 * `GET /health?nonce=<hex>` answers `proof = HMAC-SHA256(token, label + nonce)`. The token itself never travels. A listener that only
 * read host.json (pid + port) cannot compute it. Node only (the desktop's main process and the host).
 */
export const HOST_PROOF = { param: 'nonce', field: 'proof', label: 'idx-host-proof:v1:', nonceBytes: 16, noncePattern: /^[0-9a-f]{16,64}$/ } as const;

export function newProofNonce(): string { return randomBytes(HOST_PROOF.nonceBytes).toString('hex'); }

export function hostProof(token: string, nonce: string): string {
  return createHmac('sha256', token).update(HOST_PROOF.label + nonce).digest('hex');
}

export function proofMatches(token: string, nonce: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(hostProof(token, nonce));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
