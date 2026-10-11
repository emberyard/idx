import { SECRETS } from '@idx/protocol/config';

/** The slice of Electron's `safeStorage` this module uses (the async API, as Electron's docs recommend). */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Linux only; Electron returns a value elsewhere too, but it means nothing there. */
  getSelectedStorageBackend(): string;
}

/** The wrapped key file (`SECRETS.keyFile` in the data root). `read` resolves null when it does not exist. */
export interface KeyFileIo {
  read(): Promise<Buffer | null>;
  /** Owner-only (0600). Must not replace an existing file. */
  create(data: Buffer): Promise<void>;
  replace(data: Buffer): Promise<void>;
}

/** What the host's `secrets.provide` takes. */
export type SecretsProvision = { key: string } | { unavailable: string };

export interface DataKeyDeps {
  safeStorage: SafeStorageLike;
  io: KeyFileIo;
  platform: NodeJS.Platform;
  randomKey(): Buffer;
}

/**
 * IDX-34: the host (plain Node) cannot reach the keychain, so desktop main owns the one secret that matters: a random
 * 32-byte data key, kept on disk only as safeStorage ciphertext (macOS: encrypted with a key held in the login
 * Keychain). Main unwraps it and hands it to the host, which seals profile secrets with it.
 * Fails closed: no secure store, a Linux `basic_text` backend (a hard-coded password), or a key file the Keychain can
 * no longer open → `{ unavailable }` and the host refuses to save. The existing key file is never overwritten then.
 */
export async function provisionDataKey(d: DataKeyDeps): Promise<SecretsProvision> {
  const ss = d.safeStorage;
  if (!ss.isEncryptionAvailable() || !(await ss.isAsyncEncryptionAvailable())) return { unavailable: SECRETS.copy.reasonNoEncryption };
  if (d.platform === 'linux') {
    const backend = ss.getSelectedStorageBackend();
    if (backend === 'basic_text' || backend === 'unknown') return { unavailable: SECRETS.copy.reasonBasicText };
  }
  const wrapped = await d.io.read();
  if (wrapped === null) {
    const key = d.randomKey();
    await d.io.create(await ss.encryptStringAsync(key.toString('base64')));
    return { key: key.toString('base64') };
  }
  let unwrapped: { result: string; shouldReEncrypt: boolean };
  try {
    unwrapped = await ss.decryptStringAsync(wrapped);
  } catch {
    return { unavailable: SECRETS.copy.reasonUnreadable };
  }
  if (Buffer.from(unwrapped.result, 'base64').length !== SECRETS.keyBytes) return { unavailable: SECRETS.copy.reasonUnreadable };
  if (unwrapped.shouldReEncrypt) await d.io.replace(await ss.encryptStringAsync(unwrapped.result));
  return { key: unwrapped.result };
}

/**
 * Unwraps once per app run (one Keychain access) and re-sends on every host (re)connect: a restarted host starts
 * locked. A failed send is logged; the next connect tries again.
 */
export class SecretsProvider {
  #provision: Promise<SecretsProvision> | null = null;

  constructor(
    private readonly deps: DataKeyDeps & {
      send(p: SecretsProvision): Promise<unknown>;
      log(level: 'info' | 'warn', message: string): void;
    },
  ) {}

  async provide(): Promise<void> {
    this.#provision ??= provisionDataKey(this.deps).catch((err: unknown): SecretsProvision => {
      this.deps.log('warn', `secrets: ${String(err)}`);
      return { unavailable: SECRETS.copy.reasonUnreadable };
    });
    const p = await this.#provision;
    if ('unavailable' in p) this.deps.log('warn', `secrets unavailable: ${p.unavailable}`);
    try {
      await this.deps.send(p);
    } catch (err) {
      this.deps.log('warn', `secrets.provide failed: ${String(err)}`); // never the key
    }
  }
}
