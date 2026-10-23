import { ACCOUNT_KIND_INFO, DEFAULT_PROFILE_ID, type AccountKindInfo } from '#config';
import type { Profile } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

/** ticket 68: an account's kind info; a profile from an older host (no kind) is its provider's "your setup". */
export function kindInfo(p: Pick<Profile, 'kind' | 'provider'>): AccountKindInfo {
  return ACCOUNT_KIND_INFO[p.kind ?? (p.provider === 'gemini' ? 'gemini-default' : p.provider === 'cursor' ? 'cursor-default' : 'claude-default')];
}
/** ticket 275: an Antigravity account (a terminal-only agent: nothing is typed or read for the user). */
export const isAntigravity = (p: Pick<Profile, 'kind' | 'provider'> | undefined): boolean => p !== undefined && kindInfo(p).agent === 'antigravity';
/** Billed per token: never auto-selected, never a fallback, one confirm per project. */
export const isMetered = (p: Pick<Profile, 'kind' | 'provider' | 'metered'>): boolean => p.metered ?? kindInfo(p).metered;
/** The user confirmed this metered account for this project (always true for a non-metered one). */
export const consentedIn = (p: Profile, projectId: string | null): boolean =>
  !isMetered(p) || (projectId !== null && (p.consentedProjects ?? []).includes(projectId));

/** Personal (the default Claude profile) first, then other Claude profiles, then the rest; by label within each. */
export function sortProfiles(list: readonly Profile[]): Profile[] {
  const rank = (p: Profile) => (p.id === DEFAULT_PROFILE_ID ? 0 : p.provider === 'claude' ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
}

/**
 * Account for a new chat in a project: the one pinned as its default, else the last one used there, else the last one used anywhere, else the
 * Settings default, else `personal`, else the first Claude account, else the first account. Only ids that still exist,
 * and never a metered account (ticket 68: those are picked by hand, every time).
 */
export function profileForProject(profiles: readonly Profile[], projectId: string | null): string | null {
  const ids = new Set(profiles.filter((p) => !isMetered(p)).map((p) => p.id));
  const prefs = usePrefs.getState();
  const candidates = [
    projectId ? prefs.defaultAccountByProject[projectId] : undefined, // ticket 288: the pinned default wins over the last one used
    projectId ? prefs.profileByProject[projectId] : undefined,
    prefs.lastProfileId ?? undefined,
    prefs.defaultProfileId ?? undefined,
    DEFAULT_PROFILE_ID,
    profiles.find((p) => p.provider === 'claude' && !isMetered(p))?.id,
    profiles.find((p) => !isMetered(p))?.id,
  ];
  return candidates.find((id): id is string => id !== undefined && ids.has(id)) ?? null;
}

export function rememberProfile(projectId: string | null, profileId: string): void {
  const prefs = usePrefs.getState();
  if ((!projectId || prefs.profileByProject[projectId] === profileId) && prefs.lastProfileId === profileId) return;
  prefs.update({ ...(projectId ? { profileByProject: { ...prefs.profileByProject, [projectId]: profileId } } : {}), lastProfileId: profileId });
}

/** ticket 288: pin (or, with null, clear) the account new chats in a project start with. A metered account can never be pinned. */
export function setProjectDefaultAccount(projectId: string, profileId: string | null): void {
  const prefs = usePrefs.getState();
  const { [projectId]: _old, ...rest } = prefs.defaultAccountByProject;
  prefs.update({ defaultAccountByProject: profileId === null ? rest : { ...rest, [projectId]: profileId } });
}
