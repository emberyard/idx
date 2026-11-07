import { SECRETS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { SecretsStatus } from '@idx/protocol/schemas';

/** The slice of Electron's `safeStorage` this module uses (the async API, as Electron's docs recommend). */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Linux only; Electron returns a value elsewhere too, but it means nothing there. */
  getSelectedStorageBackend(): string;
}

/**
 * Whether safeStorage's backend is a real secret store. macOS ignores the backend name (the Keychain).
 * Linux refuses `basic_text` and `unknown` (a hard-coded password). Windows refuses `basic_text` and keeps DPAPI.
 * On macOS the caller must not ask Electron for the backend: that can prompt the Keychain before a key is needed.
 */
export function secretsBackendOk(platform: string, backend: string): boolean {
  if (platform === 'linux') return backend !== 'basic_text' && backend !== 'unknown';
  if (platform === 'win32') return backend !== 'basic_text';
  return true;
}

/** The wrapped key file (`SECRETS.keyFile` in the data root). `read` resolves null when it does not exist. */
export interface KeyFileIo {
  read(): Promise<Buffer | null>;
  /** Owner-only (0600). Must not replace an existing file. */
  create(data: Buffer): Promise<void>;
  replace(data: Buffer): Promise<void>;
  /** Deletes it (no error when it is already gone). */
  remove(): Promise<void>;
}

/** A key for the host (`fresh` = generated just now), or why there is none. */
export type Provision = { key: string; fresh: boolean } | { unavailable: string };

export interface DataKeyDeps {
  safeStorage: SafeStorageLike;
  io: KeyFileIo;
  platform: NodeJS.Platform;
  randomKey(): Buffer;
}

/**
 * Wraps safeStorage so every call is logged (method name only, never data). It is the audit trail behind "no Keychain
 * access until a key is needed" (IDX-34): an unsigned or ad-hoc build may show a Keychain prompt on each access.
 */
export function auditedSafeStorage(ss: SafeStorageLike, log: (message: string) => void): SafeStorageLike {
  const note = (m: string): void => { log(`safeStorage.${m}`); };
  return {
    isEncryptionAvailable: () => { note('isEncryptionAvailable'); return ss.isEncryptionAvailable(); },
    isAsyncEncryptionAvailable: () => { note('isAsyncEncryptionAvailable'); return ss.isAsyncEncryptionAvailable(); },
    encryptStringAsync: (p) => { note('encryptStringAsync'); return ss.encryptStringAsync(p); },
    decryptStringAsync: (b) => { note('decryptStringAsync'); return ss.decryptStringAsync(b); },
    getSelectedStorageBackend: () => { note('getSelectedStorageBackend'); return ss.getSelectedStorageBackend(); },
  };
}

/**
 * IDX-34: the host (plain Node) cannot reach the keychain, so desktop main owns the one secret that matters: a random
 * 32-byte data key, kept on disk only as safeStorage ciphertext (macOS: encrypted with a key held in the login
 * Keychain). Called only when the host asks for the key. Fails closed: no secure store, a Linux `basic_text` backend
 * (a hard-coded password), a key file the Keychain cannot open, or a missing key file while sealed keys exist
 * (`sealed`) → `{ unavailable }` with what to do; the host then refuses to save. An existing key file is never
 * overwritten here; only Reset saved keys… deletes it.
 */
export async function provisionDataKey(d: DataKeyDeps, o: { sealed: boolean }): Promise<Provision> {
  const wrapped = await d.io.read();
  // Checked before any Keychain access: a new key could never open what is already sealed.
  if (wrapped === null && o.sealed) return { unavailable: SECRETS.copy.reasonKeyFileMissing };
  const ss = d.safeStorage;
  if (!ss.isEncryptionAvailable() || !(await ss.isAsyncEncryptionAvailable())) return { unavailable: SECRETS.copy.reasonNoEncryption };
  if (!secretsBackendOk(d.platform, d.platform === 'darwin' ? 'keychain' : ss.getSelectedStorageBackend())) {
    return { unavailable: SECRETS.copy.reasonBasicText };
  }
  if (wrapped === null) {
    const key = d.randomKey();
    await d.io.create(await ss.encryptStringAsync(key.toString('base64')));
    return { key: key.toString('base64'), fresh: true };
  }
  let unwrapped: { result: string; shouldReEncrypt: boolean };
  try {
    unwrapped = await ss.decryptStringAsync(wrapped);
  } catch {
    return { unavailable: SECRETS.copy.reasonUnreadable };
  }
  if (Buffer.from(unwrapped.result, 'base64').length !== SECRETS.keyBytes) return { unavailable: SECRETS.copy.reasonUnreadable };
  if (unwrapped.shouldReEncrypt) await d.io.replace(await ss.encryptStringAsync(unwrapped.result));
  return { key: unwrapped.result, fresh: false };
}

/** The host's "that key does not open the sealed keys". */
const isConflict = (err: unknown): err is Error => err instanceof Error && (err as { code?: unknown }).code === RpcErrorCode.Conflict;

/** The host calls desktop main makes for secrets (all but `status` carry the provider token). */
export interface SecretsHost {
  status(): Promise<SecretsStatus>;
  provide(p: { providerToken: string; key: string; fresh?: boolean } | { providerToken: string; unavailable: string }): Promise<SecretsStatus>;
  reset(providerToken: string): Promise<SecretsStatus>;
}

export type ResetOutcome = { ok: true } | { ok: false; message: string };

/**
 * Desktop main's side of the secret store. Lazy: it touches safeStorage only when the host reports `keyRequested`
 * (a saved key is needed, one is being saved, or plaintext waits to be migrated), and at most once per app run for a
 * good key, which it then re-sends to a restarted host without asking the Keychain again.
 */
export class SecretsProvider {
  #key: string | null = null;
  #inflight: Promise<void> | null = null;

  constructor(
    private readonly deps: DataKeyDeps & {
      host: SecretsHost;
      /** The provider token of the running host (null when this desktop did not spawn it and has no token file). */
      providerToken(): Promise<string | null>;
      log(level: 'info' | 'warn', message: string): void;
    },
  ) {}

  /** After every (re)connect: a host that is already waiting (e.g. eager resume) gets the key now. */
  async sync(): Promise<void> {
    try {
      await this.onStatus(await this.deps.host.status());
    } catch (err) {
      this.deps.log('warn', `secrets.status failed: ${String(err)}`);
    }
  }

  /** `secrets.changed` from the host. */
  onStatus(s: SecretsStatus): Promise<void> {
    if (s.state !== 'locked' || !s.keyRequested) return Promise.resolve();
    this.#inflight ??= this.#provide(s.sealed).finally(() => { this.#inflight = null; });
    return this.#inflight;
  }

  /** Settings ▸ Reset saved keys…: the host wipes its sealed keys, then the wrapped key file goes too. */
  async reset(): Promise<ResetOutcome> {
    const token = await this.deps.providerToken();
    if (token === null) return { ok: false, message: SECRETS.copy.noProvider };
    try {
      await this.deps.host.reset(token);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    this.#key = null;
    await this.deps.io.remove();
    this.deps.log('info', 'saved keys reset; a new key is made on the next save');
    return { ok: true };
  }

  async #provide(sealed: boolean): Promise<void> {
    const token = await this.deps.providerToken();
    if (token === null) { this.deps.log('warn', 'secrets: no provider token for this host'); return; }
    let p: Provision;
    if (this.#key !== null) p = { key: this.#key, fresh: false };
    else {
      try {
        p = await provisionDataKey(this.deps, { sealed });
      } catch (err) {
        this.deps.log('warn', `secrets: ${String(err)}`);
        p = { unavailable: SECRETS.copy.reasonUnreadable };
      }
    }
    if ('unavailable' in p) this.deps.log('warn', `secrets unavailable: ${p.unavailable}`);
    try {
      await this.deps.host.provide('key' in p ? { providerToken: token, key: p.key, ...(p.fresh ? { fresh: true } : {}) } : { providerToken: token, unavailable: p.unavailable });
      if ('key' in p) this.#key = p.key;
    } catch (err) {
      this.deps.log('warn', `secrets.provide failed: ${String(err)}`); // never the key
      // The host refused our Keychain key (it does not open the sealed keys): a rejected key changes nothing on the
      // host, so say why, which shows the user the reason and Reset saved keys… instead of a silent timeout.
      if ('key' in p && isConflict(err)) {
        await this.deps.host.provide({ providerToken: token, unavailable: err.message }).catch(() => undefined);
      }
    }
  }
}
