import { AGENT_ACTIVITY, LIMIT_REACHED } from '#config';
import { create } from 'zustand';
import { latestLimit } from '../chat/timeline';
import type { AccountUsage, Message, Profile } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { kindInfo } from '../store/profiles';
import { isReached, useAccountMeta } from './meta';

/**
 * ticket 314: "is this account's plan limit reached right now, which one, and when does it reset": from the usage the CLI last
 * reported (rate_limit_event, the same data as the composer chip) and, for a chat, from the chat's own limit notice.
 */
export interface LimitReach { windowId: string | null; /** "Weekly", "Session"… */ name: string; resetsAt: number | undefined }

export const windowNameOf = (id: string | null | undefined): string => (id ? LIMIT_REACHED.windowName[id] : undefined) ?? LIMIT_REACHED.fallbackName;

/** The window a limit notice's title is about ("Usage limit reached · weekly limit"). */
export function nameFromText(text: string): string {
  const t = text.toLowerCase();
  if (/weekly opus/.test(t)) return LIMIT_REACHED.windowName.seven_day_opus!;
  if (/weekly sonnet/.test(t)) return LIMIT_REACHED.windowName.seven_day_sonnet!;
  if (/weekly|7-day|seven/.test(t)) return LIMIT_REACHED.windowName.seven_day!;
  if (/5-hour|five.hour|session/.test(t)) return LIMIT_REACHED.windowName.five_hour!;
  if (/extra usage|overage/.test(t)) return LIMIT_REACHED.windowName.overage!;
  return LIMIT_REACHED.fallbackName;
}
/** A failure text that is really "the plan limit was reached". */
export const isLimitText = (text: string | null | undefined): boolean =>
  !!text && /(usage|rate|weekly|session|5-hour)\s+limit|hit your limit|limit reached|out of (extra )?usage/i.test(text);

/** "3:30 PM" today, "Sun 3:30 PM" another day. */
export function whenText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** The reached window that stays blocked longest (a weekly beats a session), from an account's last usage report. */
export function reachFromUsage(u: AccountUsage | undefined, now = Date.now()): LimitReach | null {
  if (!u) return null;
  const reached = u.windows.filter((w) => isReached(w) && (w.resetsAt === undefined || w.resetsAt > now));
  if (reached.length === 0) return null;
  const top = [...reached].sort((a, b) => (b.resetsAt ?? Infinity) - (a.resetsAt ?? Infinity))[0]!;
  return { windowId: top.id, name: windowNameOf(top.id), resetsAt: top.resetsAt };
}

/** The chat's newest limit notice, when it says reached and its reset has not passed. */
export function reachFromMessages(messages: readonly Message[], now = Date.now()): LimitReach | null {
  const n = latestLimit(messages);
  if (!n || n.limitStatus !== 'rejected') return null;
  if (n.resetsAt !== undefined && n.resetsAt <= now) return null;
  return { windowId: null, name: nameFromText(n.title), resetsAt: n.resetsAt };
}

export const chatReach = (u: AccountUsage | undefined, messages: readonly Message[], now = Date.now()): LimitReach | null =>
  reachFromUsage(u, now) ?? reachFromMessages(messages, now);

const NONE: readonly Message[] = [];
/** The limit state of a chat's account (usage and the chat's own notice), re-checked on the limit tick so it clears itself at the reset. */
export function useChatLimit(sessionId: string | null): { reach: LimitReach | null; account: Profile | null; now: number } {
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? NONE : NONE));
  const profileId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId ?? null : null));
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const now = useNow(AGENT_ACTIVITY.limitTickMs);
  return { reach: chatReach(usage, messages, now), account, now };
}

/** The quiet sidebar tooltip for a chat's dot when its account has reached a limit; undefined otherwise. */
export function useLimitTip(profileId: string | null | undefined): string | undefined {
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const now = useNow(AGENT_ACTIVITY.limitTickMs);
  const reach = reachFromUsage(usage, now);
  return reach ? LIMIT_REACHED.copy.dotTip(reach.name, reach.resetsAt !== undefined ? whenText(reach.resetsAt, now) : null) : undefined;
}

/** Other accounts this chat may switch to by hand: the same agent, a sign-in (never a metered key). Never automatic. */
export function switchTargets(profiles: readonly Profile[], current: Profile | undefined, signInOnly = false): Profile[] {
  if (!current) return [];
  const agent = kindInfo(current).agent;
  return profiles.filter((p) => p.id !== current.id && kindInfo(p).agent === agent && (!signInOnly || kindInfo(p).signIn));
}

/** "Notify me when it resets" choices made this run: key -> the reset time the reminder was set for. */
export const useLimitReminders = create<{ at: Record<string, number>; mark(key: string, at: number): void; clear(key: string): void }>((set) => ({
  at: {},
  mark: (key, at) => set((s) => ({ at: { ...s.at, [key]: at } })),
  clear: (key) => set((s) => { const { [key]: _gone, ...rest } = s.at; return { at: rest }; }),
}));
export const reminderKey = (profileId: string): string => `limit:${profileId}`;
