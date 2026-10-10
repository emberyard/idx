import type { Profile, Provider } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { notFound } from '../errors.js';

interface ProfileRow { id: string; label: string; provider: Provider; env: string }

const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  label: r.label,
  provider: r.provider,
  env: JSON.parse(r.env) as Record<string, string>,
});

export class ProfileService {
  constructor(private readonly deps: HostDeps) {}

  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map(toProfile);
  }

  get(id: string): Profile {
    const row = this.deps.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!row) throw notFound('profile', id);
    return toProfile(row);
  }
}
