import { ACCOUNT_KIND_INFO, DEFAULT_PROFILE_ID, agyChatDeclared, TERMINAL_START_CLIS, type AccountKindInfo, type AgentChoice } from '#config';
import type { Profile } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

/** ticket 68: an account's kind info; a profile from an older host (no kind) is its provider's "your setup". */
export function kindInfo(p: Pick<Profile, 'kind' | 'provider'>): AccountKindInfo {
  return ACCOUNT_KIND_INFO[p.kind ?? (p.provider === 'gemini' ? 'gemini-default' : p.provider === 'cursor' ? 'cursor-default' : p.provider === 'acp' ? 'acp' : 'claude-default')];
}
/** An Antigravity account, whether its chats open here or in the terminal. */
export const isAntigravityAgent = (p: Pick<Profile, 'kind' | 'provider'> | undefined): boolean =>
  p !== undefined && kindInfo(p).agent === 'antigravity';
/**
 * ticket 275: an Antigravity account whose chats still open in the terminal.
 * ticket 1705: chats open in the chat view by default; only an account with a stored Off (and not a business one) is a terminal account.
 */
export const isAntigravity = (p: (Pick<Profile, 'kind' | 'provider'> & { env?: Profile['env'] | undefined }) | undefined): boolean =>
  isAntigravityAgent(p) && !agyChatDeclared(Object.keys(p?.env ?? {}));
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

/** ticket 471 (D4): the CLI a profile runs (Antigravity is its own CLI, though its provider is Gemini). */
export const agentChoiceOf = (p: Pick<Profile, 'kind' | 'provider'>): AgentChoice => kindInfo(p).agent;

/** ticket 471 (D4): the CLI new chats in a project start on: its own pin, else Settings; `null` = follow the last one used. */
export function startCliFor(projectId: string | null): AgentChoice | null {
  const prefs = usePrefs.getState();
  const own = projectId ? prefs.newChatCliByProject[projectId] : undefined;
  if (own) return own;
  return prefs.newChatCli === 'last' ? null : prefs.newChatCli;
}

/** ticket 471: the account to open a CLI on: the last one used there (this project, then anywhere), the Settings default if it is one, else its first. Never a metered one. */
function accountOfCli(profiles: readonly Profile[], projectId: string | null, cli: AgentChoice): string | undefined {
  const mine = new Set(profiles.filter((p) => !isMetered(p) && agentChoiceOf(p) === cli).map((p) => p.id));
  const prefs = usePrefs.getState();
  const used = (id: string | undefined | null) => (id !== undefined && id !== null && mine.has(id) ? id : undefined);
  // ticket 1720: the account last used with this CLI on ANY chat comes first; a project's own memory is only a fallback.
  return used(prefs.lastProfileByCli[cli]) ?? used(projectId ? prefs.profileByProject[projectId] : undefined) ?? used(prefs.lastProfileId) ?? used(prefs.defaultProfileId) ?? [...mine][0];
}

/**
 * Account for a new chat in a project: the one pinned as its default; else the CLI chosen in Settings or pinned for the project (ticket 471, "New
 * chats start with"), on the account last used with it; else the last one used there, else the last one used anywhere, else the Settings default,
 * else `personal`, else the first Claude account, else the first account. Only ids that still exist,
 * and never a metered account (ticket 68: those are picked by hand, every time). A chosen CLI with no usable account falls through.
 */
export function profileForProject(profiles: readonly Profile[], projectId: string | null): string | null {
  return newChatAccount(profiles, projectId).id;
}

/** Ticket 1384: an account whose agent the host found missing or broken on this Mac. Unknown counts as usable. */
export const isUnavailable = (p: Pick<Profile, 'available'> | undefined): boolean => p?.available === false;

/**
 * Ticket 1384: the account a new chat starts on (as `profileForProject`), never one whose agent cannot run here; `gone` is the account the
 * person's own choice pointed at when that agent is missing now, so the composer can say once why it starts elsewhere.
 */
export function newChatAccount(profiles: readonly Profile[], projectId: string | null, recent: readonly string[] = []): { id: string | null; gone?: Profile } {
  const usable = profiles.filter((p) => !isUnavailable(p));
  const id = pickAccount(usable, projectId, recent);
  const wanted = pickAccount(profiles, projectId);
  const gone = wanted !== null && wanted !== id ? profiles.find((p) => p.id === wanted && isUnavailable(p)) : undefined;
  return { id, ...(gone ? { gone } : {}) };
}

/** `recent`: account ids of the chats used most recently, newest first. When the remembered choices are gone, the newest one still available wins over an arbitrary account. */
function pickAccount(profiles: readonly Profile[], projectId: string | null, recent: readonly string[] = []): string | null {
  const ids = new Set(profiles.filter((p) => !isMetered(p)).map((p) => p.id));
  const prefs = usePrefs.getState();
  const cli = startCliFor(projectId);
  const candidates = [
    projectId ? prefs.defaultAccountByProject[projectId] : undefined, // ticket 288: the pinned default wins over the last one used
    cli ? accountOfCli(profiles, projectId, cli) : undefined,
    prefs.lastProfileId ?? undefined, // ticket 1720: the account last used on any chat beats the project's own memory
    projectId ? prefs.profileByProject[projectId] : undefined,
    prefs.defaultProfileId ?? undefined,
    ...recent,
    DEFAULT_PROFILE_ID,
    profiles.find((p) => p.provider === 'claude' && !isMetered(p))?.id,
    profiles.find((p) => !isMetered(p))?.id,
  ];
  return candidates.find((id): id is string => id !== undefined && ids.has(id)) ?? null;
}

/** ticket 471 (D4): pin (or, with null, clear) the CLI new chats in a project start on. */
export function setProjectStartCli(projectId: string, cli: AgentChoice | null): void {
  const prefs = usePrefs.getState();
  const { [projectId]: _old, ...rest } = prefs.newChatCliByProject;
  prefs.update({ newChatCliByProject: cli === null ? rest : { ...rest, [projectId]: cli } });
}

export function rememberProfile(projectId: string | null, profileId: string, cli?: AgentChoice): void {
  const prefs = usePrefs.getState();
  const sameCli = cli === undefined || prefs.lastProfileByCli[cli] === profileId;
  if ((!projectId || prefs.profileByProject[projectId] === profileId) && prefs.lastProfileId === profileId && sameCli) return;
  prefs.update({
    ...(projectId ? { profileByProject: { ...prefs.profileByProject, [projectId]: profileId } } : {}),
    lastProfileId: profileId,
    ...(cli ? { lastProfileByCli: { ...prefs.lastProfileByCli, [cli]: profileId } } : {}),
  });
}

/** ticket 288: pin (or, with null, clear) the account new chats in a project start with. A metered account can never be pinned. */
export function setProjectDefaultAccount(projectId: string, profileId: string | null): void {
  const prefs = usePrefs.getState();
  const { [projectId]: _old, ...rest } = prefs.defaultAccountByProject;
  prefs.update({ defaultAccountByProject: profileId === null ? rest : { ...rest, [projectId]: profileId } });
}

/** ticket 476: the CLIs whose Start card is the generic terminal one (Antigravity has its own: it is always a terminal). */
const TERMINAL_CARD_CLIS: readonly AgentChoice[] = ['claude', 'grok', 'cursor'];
/** ticket 476: this account's CLI can start as a terminal chat from the ⌥⌘T Start card. */
export const canStartInTerminal = (p: Pick<Profile, 'kind' | 'provider'> | undefined): boolean =>
  p !== undefined && TERMINAL_CARD_CLIS.includes(agentChoiceOf(p)) && TERMINAL_START_CLIS[agentChoiceOf(p)];

/** ticket 476: the account ⌥⌘T opens on: the one last started in a terminal, else the draft's own when it can, else the first Claude account. */
export function terminalStartProfile(profiles: readonly Profile[], draftProfileId: string | null | undefined): Profile | undefined {
  const last = usePrefs.getState().lastTerminalProfileId;
  const pick = (id: string | null | undefined) => { const p = profiles.find((x) => x.id === id); return canStartInTerminal(p) ? p : undefined; };
  return pick(last) ?? pick(draftProfileId) ?? profiles.find((p) => canStartInTerminal(p) && agentChoiceOf(p) === 'claude') ?? profiles.find((p) => canStartInTerminal(p));
}

/**
 * ticket 1157: the CLI and account a started chat's chip names. The chat's own `kind` is the truth for the CLI; its `profileId` can point
 * at another CLI's account (a seeded or restored chat), and then the old lookup fell through to "claude". The account is used only
 * when it belongs to the chat's CLI; otherwise the chip names the CLI alone.
 */
export function chatCli(profiles: readonly Profile[], session: { kind: string; profileId: string } | undefined, draftProfileId: string | null | undefined): { profile: Profile | undefined; cli: AgentChoice } {
  const id = session?.profileId ?? draftProfileId;
  const found = profiles.find((p) => p.id === id);
  if (!session || session.kind === 'shell') return { profile: found, cli: found ? kindInfo(found).agent : 'claude' };
  const kind = session.kind as AgentChoice;
  if (found && found.provider === session.kind) return { profile: found, cli: kindInfo(found).agent };
  return { profile: undefined, cli: kind };
}
