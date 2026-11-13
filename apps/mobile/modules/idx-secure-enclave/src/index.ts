import { requireNativeModule } from 'expo-modules-core';

/** JS face of the Secure Enclave. The private key never crosses this boundary. */
export interface IdxSecureEnclave {
  /** Uncompressed SEC1 P-256 point, base64url, no padding. */
  publicKey(): Promise<string>;
  /** ECDSA-SHA256 DER signature of `message` (base64url). Face ID runs inside the enclave call. */
  sign(message: string): Promise<string>;
  deleteKey(): Promise<void>;
}

export default requireNativeModule<IdxSecureEnclave>('IdxSecureEnclave');
