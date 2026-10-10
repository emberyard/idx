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

/** Env keys whose values never leave the host (e.g. GEMINI_API_KEY). */
const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD)/i;
export const REDACTED = '••••';

export class ProfileService {
  constructor(private readonly deps: HostDeps) {}

  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map(toProfile);
  }

  /** What `profile.list` sends to windows: secret-looking env values are redacted. */
  listPublic(): Profile[] {
    return this.list().map((p) => ({
      ...p,
      env: Object.fromEntries(Object.entries(p.env).map(([k, v]) => [k, SECRET_KEY.test(k) ? REDACTED : v])),
    }));
  }

  get(id: string): Profile {
    const row = this.deps.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!row) throw notFound('profile', id);
    return toProfile(row);
  }
}
