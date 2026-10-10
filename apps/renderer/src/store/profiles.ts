import { DEFAULT_PROFILE_ID } from '#config';
import type { Profile } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

/** Personal (the default Claude profile) first, then other Claude profiles, then the rest; by label within each. */
export function sortProfiles(list: readonly Profile[]): Profile[] {
  const rank = (p: Profile) => (p.id === DEFAULT_PROFILE_ID ? 0 : p.provider === 'claude' ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
}

/**
 * Profile for a new session in a project: the last one used there, else the last one used anywhere, else the
 * Settings default, else `personal`, else the first Claude profile, else the first profile. Only ids that still exist.
 */
export function profileForProject(profiles: readonly Profile[], projectId: string | null): string | null {
  const ids = new Set(profiles.map((p) => p.id));
  const prefs = usePrefs.getState();
  const candidates = [
    projectId ? prefs.profileByProject[projectId] : undefined,
    prefs.lastProfileId ?? undefined,
    prefs.defaultProfileId ?? undefined,
    DEFAULT_PROFILE_ID,
    profiles.find((p) => p.provider === 'claude')?.id,
    profiles[0]?.id,
  ];
  return candidates.find((id): id is string => id !== undefined && ids.has(id)) ?? null;
}

export function rememberProfile(projectId: string | null, profileId: string): void {
  const prefs = usePrefs.getState();
  if ((!projectId || prefs.profileByProject[projectId] === profileId) && prefs.lastProfileId === profileId) return;
  prefs.update({ ...(projectId ? { profileByProject: { ...prefs.profileByProject, [projectId]: profileId } } : {}), lastProfileId: profileId });
}
