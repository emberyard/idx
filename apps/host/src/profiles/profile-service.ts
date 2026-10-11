import type { Profile, Provider } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';

interface ProfileRow { id: string; label: string; provider: Provider; env: string; model: string | null }

const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  label: r.label,
  provider: r.provider,
  env: JSON.parse(r.env) as Record<string, string>,
  ...(r.model === null ? {} : { model: r.model }),
});

export const REDACTED = '••••';
/** Values shorter than this are fully masked: showing their last 2 chars would reveal too much of them. */
const MIN_HINT_LENGTH = 8;

/**
 * Every env value is masked for the wire, no name heuristics (DB_PASS, DATABASE_URL, GITHUB_PAT… all leak under an
 * allow/deny list). Keys stay visible; long values keep their last 2 chars so the user can tell keys apart.
 */
export const maskEnvValue = (v: string): string => (v.length >= MIN_HINT_LENGTH ? `${REDACTED}${v.slice(-2)}` : REDACTED);

export class ProfileService {
  constructor(private readonly deps: HostDeps) {}

  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map(toProfile);
  }

  /** What `profile.list` sends to windows: every env value masked. Raw values never leave the host. */
  listPublic(): Profile[] {
    return this.list().map((p) => ({
      ...p,
      env: Object.fromEntries(Object.entries(p.env).map(([k, v]) => [k, maskEnvValue(v)])),
    }));
  }

  /** Sets one env var (null clears it) and returns the masked copy for the wire. */
  setEnv(id: string, name: string, value: string | null): Profile {
    const env = { ...this.get(id).env };
    if (value === null) delete env[name];
    else env[name] = value;
    this.deps.db.prepare('UPDATE profiles SET env = ? WHERE id = ?').run(JSON.stringify(env), id);
    const p = this.get(id);
    return { ...p, env: Object.fromEntries(Object.entries(p.env).map(([k, v]) => [k, maskEnvValue(v)])) };
  }

  get(id: string): Profile {
    const row = this.deps.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!row) throw notFound('profile', id);
    return toProfile(row);
  }
}
