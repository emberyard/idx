import { b64urlDecode, b64urlEncode } from './b64';
import type { ApprovalEnclave } from './enclave';

const utf8 = new TextEncoder();

/** Browser guest QR: `idx://guest?v=2&k=<43>&n=<name>`. `k` is an ephemeral X25519 public key. */
export function decodeGuestQr(url: string): { publicKey: string; name: string } | null {
  if (!url.startsWith('idx://guest?') || url.length > 400) return null;
  const query = url.slice('idx://guest?'.length);
  if (query.includes('#') || query.includes('%')) return null;
  const parts = query.split('&');
  if (parts.length !== 3) return null;
  const values: Record<string, string> = {};
  const order = ['v', 'k', 'n'];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? '';
    const eq = part.indexOf('=');
    if (eq <= 0 || part.slice(0, eq) !== order[i]) return null;
    values[order[i]!] = part.slice(eq + 1);
  }
  if (values.v !== '2' || (values.k ?? '').length !== 43) return null;
  try { b64urlDecode(values.k ?? ''); } catch { return null; }
  const name = values.n ?? '';
  if (!/^[A-Za-z0-9 .'-]{1,40}$/.test(name)) return null;
  return { publicKey: values.k ?? '', name };
}

/**
 * Scan a borrowed browser's QR and confirm with Face ID.
 * Cancelled: `send` is not called.
 */
export async function approveGuest(opts: {
  url: string;
  enclave: ApprovalEnclave;
  send: (body: { guestPub: string; name: string; signature: string }) => void;
}): Promise<'sent' | 'cancelled' | 'refused'> {
  const guest = decodeGuestQr(opts.url);
  if (!guest) return 'refused';
  const message = utf8.encode(`idx-guest-v1\0${guest.publicKey}\0${guest.name}`);
  const sig = await opts.enclave.sign(message);
  if (sig === 'cancelled') return 'cancelled';
  opts.send({ guestPub: guest.publicKey, name: guest.name, signature: b64urlEncode(sig) });
  return 'sent';
}
