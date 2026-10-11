import { createCipheriv, createDecipheriv, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { SECRETS } from '@idx/protocol/config';
import type { SecretsStatus } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict } from '../errors.js';

const ALGO = 'aes-256-gcm';
/** Encrypted under the data key into `secret_meta.check`: a later key must decrypt it to be accepted. */
const CHECK_PLAINTEXT = 'idx-secrets-v1';
const CHECK_KEY = 'check';

interface Sealed { iv: Buffer; tag: Buffer; ciphertext: Buffer }
interface SecretRow extends Sealed { id: string; hint: string }

/** What a `secrets.provide` carries once decoded: the unwrapped key (and which store protects it), or why there is none. */
export type SecretsProvision =
  | { key: Buffer; state: 'keychain' | 'insecure' }
  | { unavailable: string };

const seal = (key: Buffer, plaintext: string, aad: string): Sealed => {
  const iv = randomBytes(SECRETS.ivBytes);
  const c = createCipheriv(ALGO, key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return { iv, tag: c.getAuthTag(), ciphertext };
};

const open = (key: Buffer, s: Sealed, aad: string): string => {
  const d = createDecipheriv(ALGO, key, s.iv);
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(s.tag);
  return Buffer.concat([d.update(s.ciphertext), d.final()]).toString('utf8');
};

const packCheck = (s: Sealed): Buffer => Buffer.concat([s.iv, s.tag, s.ciphertext]);
const unpackCheck = (b: Buffer): Sealed => ({
  iv: b.subarray(0, SECRETS.ivBytes),
  tag: b.subarray(SECRETS.ivBytes, SECRETS.ivBytes + SECRETS.tagBytes),
  ciphertext: b.subarray(SECRETS.ivBytes + SECRETS.tagBytes),
});

/**
 * Profile secrets (IDX-34). Values are AES-256-GCM sealed (row id as AAD, so a ciphertext cannot be moved to another
 * ref) into the `secrets` table. The data key is held in memory only: the host runs as plain Node and cannot reach the
 * keychain, so the desktop unwraps it with safeStorage and provides it (`secrets.provide`). Until then the store is
 * `locked`; with no secure store it is `unavailable` and refuses to save (fail closed, never plaintext).
 */
export class SecretStore {
  #key: Buffer | null = null;
  #status: SecretsStatus = { state: 'locked', message: SECRETS.copy.locked };
  readonly #waiters = new Set<() => void>();
  readonly #unlockHooks: Array<() => void> = [];

  constructor(private readonly deps: Pick<HostDeps, 'db' | 'now' | 'log' | 'broadcast'>) {}

  status(): SecretsStatus {
    return { ...this.#status };
  }

  get unlocked(): boolean {
    return this.#key !== null;
  }

  /** Runs after the first successful unlock (the plaintext migration hangs here). */
  onUnlock(hook: () => void): void {
    this.#unlockHooks.push(hook);
  }

  provide(p: SecretsProvision): SecretsStatus {
    if ('unavailable' in p) {
      // An unlocked store stays unlocked: a later "unavailable" (e.g. a second app instance) changes nothing.
      if (this.#key === null) this.#set({ state: 'unavailable', message: `${SECRETS.copy.unavailable} ${p.unavailable}` });
      return this.status();
    }
    if (p.key.length !== SECRETS.keyBytes) throw conflict(`A secrets key is ${SECRETS.keyBytes} bytes`);
    if (this.#key !== null) {
      if (this.#key.length === p.key.length && timingSafeEqual(this.#key, p.key)) return this.status();
      // Insecure test mode already owns the store; a keychain key from a desktop is not an error there.
      if (this.#status.state === 'insecure') return this.status();
      throw conflict(SECRETS.copy.mismatch);
    }
    const row = this.deps.db.prepare('SELECT value FROM secret_meta WHERE key = ?').get(CHECK_KEY) as { value: Buffer } | undefined;
    if (row) {
      try {
        if (open(p.key, unpackCheck(row.value), CHECK_KEY) !== CHECK_PLAINTEXT) throw new Error('check mismatch');
      } catch {
        this.#set({ state: 'unavailable', message: SECRETS.copy.mismatch });
        throw conflict(SECRETS.copy.mismatch);
      }
    } else {
      this.deps.db.prepare('INSERT INTO secret_meta (key, value) VALUES (?, ?)').run(CHECK_KEY, packCheck(seal(p.key, CHECK_PLAINTEXT, CHECK_KEY)));
    }
    this.#key = Buffer.from(p.key);
    this.#set(p.state === 'keychain' ? { state: 'keychain' } : { state: 'insecure', message: SECRETS.copy.insecure });
    for (const hook of this.#unlockHooks) {
      try { hook(); } catch (err) { this.deps.log('secrets unlock hook failed', err); }
    }
    for (const w of [...this.#waiters]) w();
    return this.status();
  }

  /** Resolves once unlocked; rejects with the user-facing reason when unavailable or after `timeoutMs`. */
  whenUnlocked(timeoutMs: number): Promise<void> {
    if (this.#key !== null) return Promise.resolve();
    if (this.#status.state === 'unavailable') return Promise.reject(conflict(this.#status.message ?? SECRETS.copy.unavailable));
    return new Promise<void>((resolve, reject) => {
      const done = (): void => { clearTimeout(timer); this.#waiters.delete(done); resolve(); };
      const timer = setTimeout(() => { this.#waiters.delete(done); reject(conflict(this.#status.message ?? SECRETS.copy.locked)); }, timeoutMs);
      this.#waiters.add(done);
    });
  }

  /** Seals a value; returns its ref. Refuses unless unlocked (never stores plaintext). Call inside the caller's transaction. */
  put(plaintext: string, hint: string): string {
    const key = this.#requireKey();
    const id = randomUUID();
    const s = seal(key, plaintext, id);
    this.deps.db.prepare('INSERT INTO secrets (id, iv, tag, ciphertext, hint, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, s.iv, s.tag, s.ciphertext, hint, this.deps.now());
    return id;
  }

  read(ref: string): string {
    const key = this.#requireKey();
    const row = this.deps.db.prepare('SELECT * FROM secrets WHERE id = ?').get(ref) as SecretRow | undefined;
    if (!row) throw conflict(`A saved key is missing (${ref}); enter it again in Settings ▸ Profiles`);
    return open(key, row, row.id);
  }

  /** The masked copy recorded at `put` time (safe for the wire); undefined for an unknown ref. */
  hint(ref: string): string | undefined {
    return (this.deps.db.prepare('SELECT hint FROM secrets WHERE id = ?').get(ref) as { hint: string } | undefined)?.hint;
  }

  remove(ref: string): void {
    this.deps.db.prepare('DELETE FROM secrets WHERE id = ?').run(ref);
  }

  #requireKey(): Buffer {
    if (this.#key === null) throw conflict(this.#status.message ?? SECRETS.copy.locked);
    return this.#key;
  }

  #set(s: SecretsStatus): void {
    this.#status = s;
    this.deps.broadcast('secrets.changed', this.status());
  }
}
