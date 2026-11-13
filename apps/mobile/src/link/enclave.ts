import { b64urlDecode, b64urlEncode } from './b64';

/** What the phone asks the Secure Enclave. Tests pass a fake. The private key is never returned. */
export interface ApprovalEnclave {
  publicKey(): Promise<string>;
  /** DER signature, base64url. `'cancelled'` means Face ID was dismissed: the caller sends nothing. */
  sign(message: Uint8Array): Promise<Uint8Array | 'cancelled'>;
}

let override: ApprovalEnclave | null = null;

export function setApprovalEnclave(next: ApprovalEnclave | null): void {
  override = next;
}

export function approvalEnclave(): ApprovalEnclave {
  if (override) return override;
  return nativeEnclave;
}

const nativeEnclave: ApprovalEnclave = {
  async publicKey(): Promise<string> {
    const mod = nativeModule();
    return mod.publicKey();
  },
  async sign(message: Uint8Array): Promise<Uint8Array | 'cancelled'> {
    const mod = nativeModule();
    try {
      const der = await mod.sign(b64urlEncode(message));
      return b64urlDecode(der);
    } catch (err) {
      if (cancelled(err)) return 'cancelled';
      throw err;
    }
  },
};

function nativeModule(): { publicKey(): Promise<string>; sign(message: string): Promise<string> } {
  // Loaded only on a device build. Unit tests inject a fake and never reach this.
  return require('idx-secure-enclave').default as { publicKey(): Promise<string>; sign(message: string): Promise<string> };
}

function cancelled(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const rec = err as { code?: unknown; message?: unknown };
  if (rec.code === 'ERR_CANCELLED') return true;
  return typeof rec.message === 'string' && rec.message.toLowerCase().includes('cancelled');
}
