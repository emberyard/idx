import { createCipheriv, createDecipheriv, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { parseColumn } from '../util/tolerant.js';
import { SECRETS } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { SecretsStatus } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict } from '../errors.js';

interface Sealed { iv: Buffer; tag: Buffer; ciphertext: Buffer }
interface SecretRow extends Sealed { id: string; hint: string }

/** What a provider hands over once decoded: the unwrapped key (`fresh` = just generated), or why there is none. */
export type SecretsProvision =
  | { key: Buffer; state: 'keychain' | 'insecure' | 'secret-service' | 'keyfile'; fresh?: boolean | undefined; message?: string | undefined }
  | { unavailable: string };

export interface SecretStoreOptions {
  /** The provider token this host got on stdin at spawn. Without one, nobody can provide or reset over the wire. */
  providerToken?: string | undefined;
  /** IDX_INSECURE_SECRETS=1: the store unlocks itself with this key (again after a reset). */
  insecureKey?: Buffer | undefined;
  /** Whether any profile still holds a pre-IDX-34 plaintext value (so the key is needed to migrate it). */
  hasPlaintext?: (() => boolean) | undefined;
  /** IDX-701 headless host: provides its own key (Secret Service or key file) at start and again after a reset. */
  selfProvide?: (() => Promise<SecretsProvision>) | undefined;
}

const seal = (key: Buffer, plaintext: string, aad: string): Sealed => {
  const iv = randomBytes(SECRETS.ivBytes);
  const c = createCipheriv(SECRETS.algorithm, key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return { iv, tag: c.getAuthTag(), ciphertext };
};

const open = (key: Buffer, s: Sealed, aad: string): string => {
  const d = createDecipheriv(SECRETS.algorithm, key, s.iv);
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

const sameBytes = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);
const forbidden = (): RpcError => new RpcError(RpcErrorCode.Forbidden, SECRETS.copy.noProvider);

interface Waiter { resolve(): void; reject(err: Error): void }

/**
 * Profile secrets (IDX-34). Values are AES-256-GCM sealed (row id as AAD, so a ciphertext cannot be moved to another
 * ref) into the `secrets` table. The data key is held in memory only: the host runs as plain Node and cannot reach the
 * keychain, so desktop main unwraps it with safeStorage and provides it, and only when asked (`keyRequested`): a host
 * whose profiles hold no secrets never makes the desktop touch the Keychain. Until then the store is `locked`; with no
 * usable store it is `unavailable` and refuses to save (fail closed, never plaintext). Only the holder of the provider
 * token (the desktop that spawned this host) may provide or reset.
 */
export class SecretStore {
  #key: Buffer | null = null;
  #unavailable: string | null = null;
  /** How the current key is protected, as the provider said (IDX-701 adds `secret-service` / `keyfile`). */
  #held: { state: 'keychain' | 'insecure' | 'secret-service' | 'keyfile'; message?: string | undefined } | null = null;
  readonly #waiters = new Set<Waiter>();
  readonly #unlockHooks: Array<() => void> = [];
  readonly #providerToken: Buffer | null;

  constructor(private readonly deps: Pick<HostDeps, 'db' | 'now' | 'log' | 'broadcast'>, private readonly opts: SecretStoreOptions = {}) {
    this.#providerToken = opts.providerToken ? Buffer.from(opts.providerToken, 'utf8') : null;
  }

  /** IDX_INSECURE_SECRETS=1: unlock with the test key. Call after `onUnlock` hooks are registered. */
  unlockInsecure(): void {
    if (this.opts.insecureKey) this.provide({ key: this.opts.insecureKey, state: 'insecure' });
  }

  /**
   * IDX-701: a headless host unlocks itself through `selfProvide`. A key that cannot open the sealed keys (a lost key
   * file) leaves the store `unavailable` with the reason; it never replaces them.
   */
  async unlockSelf(): Promise<SecretsStatus> {
    if (!this.opts.selfProvide) return this.status();
    let p: SecretsProvision;
    try { p = await this.opts.selfProvide(); } catch (err) { p = { unavailable: (err as Error).message }; }
    try { return this.provide(p); } catch (err) {
      this.#fail((err as Error).message);
      return this.status();
    }
  }

  status(): SecretsStatus {
    const sealed = this.#checkRow() !== undefined;
    const base = { sealed, keyRequested: this.#key === null && this.#unavailable === null && this.#keyNeeded() };
    if (this.#key !== null) {
      if (this.opts.insecureKey) return { state: 'insecure', message: SECRETS.copy.insecure, ...base };
      const held = this.#held ?? { state: 'keychain' as const };
      return { state: held.state, ...(held.message ? { message: held.message } : {}), ...base };
    }
    if (this.#unavailable !== null) return { state: 'unavailable', message: this.#unavailable, ...base };
    return { state: 'locked', message: SECRETS.copy.locked, ...base };
  }

  get unlocked(): boolean {
    return this.#key !== null;
  }

  /** Runs after each successful unlock (the plaintext migration hangs here). */
  onUnlock(hook: () => void): void {
    this.#unlockHooks.push(hook);
  }

  /** Throws unless `token` is this host's provider token. */
  authorize(token: string): void {
    const given = Buffer.from(token, 'utf8');
    if (this.#providerToken === null || !sameBytes(this.#providerToken, given)) throw forbidden();
  }

  provide(p: SecretsProvision): SecretsStatus {
    if ('unavailable' in p) {
      // An unlocked store stays unlocked: a later "unavailable" (e.g. a second app instance) changes nothing.
      if (this.#key === null) this.#fail(p.unavailable);
      return this.status();
    }
    if (p.key.length !== SECRETS.keyBytes) throw conflict(`A secrets key is ${SECRETS.keyBytes} bytes`);
    if (this.#key !== null) {
      if (sameBytes(this.#key, p.key)) return this.status(); // reconnect: same key again
      if (this.opts.insecureKey) return this.status(); // test mode owns the store
      throw conflict(SECRETS.copy.mismatch);
    }
    const check = this.#checkRow();
    if (check) {
      // A rejected key changes nothing (state, waiters): only the provider decides the store is unavailable, by saying
      // so (`{ unavailable }`). A just-generated key cannot open sealed keys (the key file was lost); never adopt it.
      if (p.fresh === true) { this.deps.log('secrets.provide rejected: a new key was offered for existing sealed keys'); throw conflict(SECRETS.copy.reasonKeyFileMissing); }
      let ok = false;
      try { ok = open(p.key, unpackCheck(check.value), SECRETS.checkKey) === SECRETS.checkPlaintext; } catch { ok = false; }
      if (!ok) { this.deps.log('secrets.provide rejected: the key does not open the sealed keys'); throw conflict(SECRETS.copy.mismatch); }
    } else {
      this.deps.db.prepare('INSERT INTO secret_meta (key, value) VALUES (?, ?)')
        .run(SECRETS.checkKey, packCheck(seal(p.key, SECRETS.checkPlaintext, SECRETS.checkKey)));
    }
    this.#key = Buffer.from(p.key);
    this.#held = { state: p.state, message: p.message };
    this.#unavailable = null;
    for (const hook of this.#unlockHooks) {
      try { hook(); } catch (err) { this.deps.log('secrets unlock hook failed', err); }
    }
    this.#broadcast();
    for (const w of [...this.#waiters]) w.resolve();
    return this.status();
  }

  /**
   * Settings ▸ Reset saved keys…: deletes every sealed value, the key check and every profile env ref, and forgets
   * the key. The next save asks the desktop for a (new) key. Pre-IDX-34 plaintext values are left for the migration.
   */
  reset(): SecretsStatus {
    this.deps.db.transaction(() => {
      for (const r of this.deps.db.prepare('SELECT id, env, config FROM profiles').all() as Array<{ id: string; env: string; config: string }>) {
        const env = parseColumn<Record<string, unknown>>(r.env, {}, { table: 'profiles', id: r.id, column: 'env' }); // IDX-550
        const config = parseColumn<Record<string, unknown>>(r.config, {}, { table: 'profiles', id: r.id, column: 'config' });
        const kept = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string'));
        const keptConfig = Object.fromEntries(Object.entries(config).filter(([, v]) => typeof v === 'string')); // IDX-68 sealed account fields
        if (Object.keys(kept).length !== Object.keys(env).length || Object.keys(keptConfig).length !== Object.keys(config).length) {
          this.deps.db.prepare('UPDATE profiles SET env = ?, config = ? WHERE id = ?').run(JSON.stringify(kept), JSON.stringify(keptConfig), r.id);
        }
      }
      this.deps.db.prepare('DELETE FROM secrets').run();
      this.deps.db.prepare('DELETE FROM secret_meta WHERE key = ?').run(SECRETS.checkKey);
    })();
    this.deps.db.pragma('wal_checkpoint(TRUNCATE)');
    this.#key = null;
    this.#held = null;
    this.#unavailable = null;
    if (this.opts.insecureKey) { this.unlockInsecure(); return this.status(); }
    if (this.opts.selfProvide) void this.unlockSelf(); // IDX-701: the same key store, with a new check row
    this.#broadcast();
    return this.status();
  }

  /**
   * Resolves once unlocked. Until then the status says `keyRequested` (and is broadcast), which is the desktop's cue
   * to open the Keychain. Rejects with the user-facing reason when unavailable or after `timeoutMs`.
   */
  whenUnlocked(timeoutMs: number): Promise<void> {
    if (this.#key !== null) return Promise.resolve();
    if (this.#unavailable !== null) return Promise.reject(conflict(this.#unavailable));
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = {
        resolve: () => { clearTimeout(timer); this.#waiters.delete(w); resolve(); },
        reject: (err) => { clearTimeout(timer); this.#waiters.delete(w); reject(err); },
      };
      const timer = setTimeout(() => { w.reject(conflict(SECRETS.copy.locked)); this.#broadcast(); }, timeoutMs);
      this.#waiters.add(w);
      this.#broadcast(); // keyRequested flips to true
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
    if (!row) throw conflict(`A saved key is missing (${ref}); enter it again in Settings ▸ Agents and accounts`);
    return open(key, row, row.id);
  }

  /**
   * IDX-1347: seals a small value kept by its owner rather than in the `secrets` table (the phone's sealed-path secrets), with the same
   * key and AEAD. Null while locked or unavailable (never plaintext).
   */
  sealValue(plaintext: string, aad: string): string | null {
    if (this.#key === null) return null;
    return packCheck(seal(this.#key, plaintext, aad)).toString('base64');
  }

  /** IDX-1347: opens a `sealValue` box. Null while locked, or for a box this key or this `aad` did not make. */
  openValue(box: string, aad: string): string | null {
    if (this.#key === null) return null;
    try { return open(this.#key, unpackCheck(Buffer.from(box, 'base64')), aad); } catch { return null; }
  }

  /** The masked copy recorded at `put` time (safe for the wire); undefined for an unknown ref. */
  hint(ref: string): string | undefined {
    return (this.deps.db.prepare('SELECT hint FROM secrets WHERE id = ?').get(ref) as { hint: string } | undefined)?.hint;
  }

  remove(ref: string): void {
    this.deps.db.prepare('DELETE FROM secrets WHERE id = ?').run(ref);
  }

  /** Someone is waiting for the key, or plaintext is waiting to be migrated. */
  #keyNeeded(): boolean {
    return this.#waiters.size > 0 || (this.opts.hasPlaintext?.() ?? false);
  }

  #checkRow(): { value: Buffer } | undefined {
    return this.deps.db.prepare('SELECT value FROM secret_meta WHERE key = ?').get(SECRETS.checkKey) as { value: Buffer } | undefined;
  }

  #requireKey(): Buffer {
    if (this.#key === null) throw conflict(this.#unavailable ?? SECRETS.copy.locked);
    return this.#key;
  }

  #fail(message: string): void {
    this.#unavailable = message;
    this.#broadcast();
    for (const w of [...this.#waiters]) w.reject(conflict(message));
  }

  #broadcast(): void {
    this.deps.broadcast('secrets.changed', this.status());
  }
}
