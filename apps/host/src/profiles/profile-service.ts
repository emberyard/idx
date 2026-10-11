import { SECRETS } from '@idx/protocol/config';
import type { Profile, Provider } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * What `profiles.env` holds per variable. Since IDX-34 every value is a `{kind:'secret', ref}` into the `secrets`
 * table; a bare string is a pre-IDX-34 plaintext value that `encryptPlaintext` replaces on the first unlock.
 */
export type StoredEnvValue = string | { kind: 'secret'; ref: string };
type StoredEnv = Record<string, StoredEnvValue>;

interface ProfileRow { id: string; label: string; provider: Provider; env: string; model: string | null }

export const REDACTED = '••••';
/** Values shorter than this are fully masked: showing their last 2 chars would reveal too much of them. */
const MIN_HINT_LENGTH = 8;

/**
 * Every env value is masked for the wire, no name heuristics (DB_PASS, DATABASE_URL, GITHUB_PAT… all leak under an
 * allow/deny list). Keys stay visible; long values keep their last 2 chars so the user can tell keys apart.
 */
export const maskEnvValue = (v: string): string => (v.length >= MIN_HINT_LENGTH ? `${REDACTED}${v.slice(-2)}` : REDACTED);

const isRef = (v: StoredEnvValue): v is { kind: 'secret'; ref: string } => typeof v === 'object' && v !== null && v.kind === 'secret';
const parseEnv = (json: string): StoredEnv => JSON.parse(json) as StoredEnv;

export class ProfileService {
  constructor(private readonly deps: HostDeps, private readonly secrets: SecretStore) {}

  /** Every profile with every env value masked. Raw values never leave the host. */
  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map((r) => this.toPublic(r));
  }

  /** What `profile.list` sends to windows (same as `list`: there is no unmasked profile shape any more). */
  listPublic(): Profile[] {
    return this.list();
  }

  get(id: string): Profile {
    return this.toPublic(this.row(id));
  }

  /**
   * The plaintext env for a driver spawn. Waits (bounded) for the desktop to unlock the store when the profile has
   * saved secrets; rejects with the user-facing reason if it stays locked or is unavailable.
   */
  async resolveEnv(id: string): Promise<Record<string, string>> {
    const env = parseEnv(this.row(id).env);
    if (Object.values(env).some(isRef)) await this.secrets.whenUnlocked(SECRETS.unlockWaitMs);
    return Object.fromEntries(Object.entries(env).map(([k, v]) => [k, isRef(v) ? this.secrets.read(v.ref) : v]));
  }

  /**
   * Sets one env var (null clears it) and returns the masked copy for the wire. A value is sealed first: when the key
   * is not loaded yet this asks the desktop for it (the first Keychain access) and waits; with no usable store it
   * refuses. Clearing never needs the key.
   */
  async setEnv(id: string, name: string, value: string | null): Promise<Profile> {
    this.row(id); // 404 before anything else
    if (value !== null) await this.secrets.whenUnlocked(SECRETS.saveWaitMs);
    this.deps.db.transaction(() => {
      const env = parseEnv(this.row(id).env);
      const previous = env[name];
      if (value === null) delete env[name];
      else env[name] = { kind: 'secret', ref: this.secrets.put(value, maskEnvValue(value)) };
      this.deps.db.prepare('UPDATE profiles SET env = ? WHERE id = ?').run(JSON.stringify(env), id);
      if (previous !== undefined && isRef(previous)) this.secrets.remove(previous.ref);
    })();
    return this.get(id);
  }

  /** Whether any profile still holds a pre-IDX-34 plaintext value (the key is needed to migrate it). */
  hasPlaintext(): boolean {
    return (this.deps.db.prepare('SELECT env FROM profiles').all() as Array<{ env: string }>)
      .some((r) => Object.values(parseEnv(r.env)).some((v) => !isRef(v)));
  }

  /**
   * IDX-34 migration: seals every pre-IDX-34 plaintext env value and overwrites its row. Runs on the first unlock
   * (SQL migrations cannot encrypt). With secure_delete on and the WAL truncated, the old bytes leave the file too.
   * Returns how many values moved.
   */
  encryptPlaintext(): number {
    let moved = 0;
    this.deps.db.transaction(() => {
      for (const r of this.deps.db.prepare('SELECT id, env FROM profiles').all() as Array<Pick<ProfileRow, 'id' | 'env'>>) {
        const env = parseEnv(r.env);
        let changed = false;
        for (const [k, v] of Object.entries(env)) {
          if (isRef(v)) continue;
          env[k] = { kind: 'secret', ref: this.secrets.put(v, maskEnvValue(v)) };
          changed = true;
          moved++;
        }
        if (changed) this.deps.db.prepare('UPDATE profiles SET env = ? WHERE id = ?').run(JSON.stringify(env), r.id);
      }
    })();
    if (moved > 0) this.deps.db.pragma('wal_checkpoint(TRUNCATE)');
    return moved;
  }

  private row(id: string): ProfileRow {
    const row = this.deps.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!row) throw notFound('profile', id);
    return row;
  }

  private toPublic(r: ProfileRow): Profile {
    const env = parseEnv(r.env);
    return {
      id: r.id,
      label: r.label,
      provider: r.provider,
      env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, isRef(v) ? (this.secrets.hint(v.ref) ?? REDACTED) : maskEnvValue(v)])),
      ...(r.model === null ? {} : { model: r.model }),
    };
  }
}
