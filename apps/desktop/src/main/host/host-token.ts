import { randomBytes } from 'node:crypto';
import { HOST_TOKEN_BYTES } from '@idx/protocol/config';
import { secretsBackendOk, type SafeStorageLike } from '../secrets/secret-key';

/**
 * IDX-1334: the host's FULL token for this desktop run. It is given to each spawned host on stdin and never written to host.json, where an
 * agent (same Mac user) could read it. So that a relaunch after a crash can still adopt the host that kept running (IDX-567), a copy is kept
 * only as safeStorage ciphertext (macOS: a key in the login Keychain that only this app may use). A live host is adopted with the unsealed
 * token; otherwise a fresh token is made. The copy is kept only when this data folder already uses the secure store (its sealed secrets key
 * exists), so a folder without saved keys still never touches the Keychain (IDX-34). Without a copy, a host a crash left running is stopped
 * and started again.
 */
export interface HostTokenDeps {
  safeStorage: SafeStorageLike;
  platform: string;
  read(): Buffer | null;
  write(sealed: Buffer): void;
  /** A host from an earlier run is alive on this data folder (its lockfile pid answers) and its lockfile has no token. */
  liveHostWithoutToken: boolean;
  /** The data folder already keeps a key in the secure store (its sealed secrets key file exists). */
  secureStoreInUse: boolean;
  log(message: string): void;
}

export async function resolveHostToken(d: HostTokenDeps): Promise<string> {
  const secure = (): boolean => {
    if (!d.secureStoreInUse) return false;
    try {
      // On macOS the backend is never asked for (that can prompt the Keychain); elsewhere a hard-coded-password backend is refused.
      return d.safeStorage.isEncryptionAvailable() && (d.platform === 'darwin' || secretsBackendOk(d.platform, d.safeStorage.getSelectedStorageBackend()));
    } catch { return false; }
  };
  if (d.liveHostWithoutToken && secure()) {
    const sealed = d.read();
    if (sealed) {
      try {
        const { result } = await d.safeStorage.decryptStringAsync(sealed);
        if (/^[a-f0-9]{64}$/.test(result)) return result;
      } catch { d.log('host token copy could not be opened; a new host will be started'); }
    }
  }
  const token = randomBytes(HOST_TOKEN_BYTES).toString('hex');
  if (secure()) {
    try { d.write(await d.safeStorage.encryptStringAsync(token)); } catch { d.log('host token copy not kept; a crash relaunch will restart the host'); }
  }
  return token;
}
