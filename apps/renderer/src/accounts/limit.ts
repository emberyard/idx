import { ACCOUNTS, AGENT_ACTIVITY, CLI_MARK, LIMIT_CARD, LIMIT_REACHED, MODELS, modelLimitOfNotice, modelScopeKey, modelScopeOf } from '#config';
import { limitRoomAgain } from '@idx/protocol/limit-view';
import { create } from 'zustand';
import { grownWords, onlyChange } from '../chat/messageFacts';
import { latestLimit } from '../chat/timeline';
import type { AccountUsage, Message, Profile } from '../host/rpc';
import { useMemo } from 'react';
import { useNow } from '../lib/useNow';
import { preload } from '../host/preload';
import { useIdx, useIdxStore } from '../store/context';
import { kindInfo } from '../store/profiles';
import { isLimitText, limitTextReset } from './limitText';
import { isReached, useAccountMeta, whenText, windowApplies } from './meta';

export { isLimitText, limitTextReset, whenText };

/**
 * ticket 314: "is this account's plan limit reached right now, which one, and when does it reset": from the usage the CLI last
 * reported (rate_limit_event, the same data as the composer chip) and, for a chat, from the chat's own limit notice.
 */
export interface LimitReach { windowId: string | null; /** "Weekly", "5-hour"… */ name: string; resetsAt: number | undefined; /** ticket 1661: set when only this one model is capped ("Fable"); the account's other models still work. */ model?: string }

const capitalise = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);
/** ticket 1661: the model a per-model window binds ("Fable" for `seven_day_model_fable`), or undefined for a whole-account window. */
export const modelOfWindow = (id: string | null | undefined): string | undefined => {
  const scope = id ? modelScopeOf(id) : undefined;
  return scope === undefined ? undefined : scope.split(' ').map(capitalise).join(' ');
};
export const windowNameOf = (id: string | null | undefined): string => (id ? LIMIT_REACHED.windowName[id] : undefined) ?? modelOfWindow(id) ?? LIMIT_REACHED.fallbackName;

/** The window a limit notice's title is about ("Usage limit reached · weekly limit"). */
export function nameFromText(text: string): string {
  const t = text.toLowerCase();
  if (/weekly opus/.test(t)) return LIMIT_REACHED.windowName.seven_day_opus!;
  if (/weekly sonnet/.test(t)) return LIMIT_REACHED.windowName.seven_day_sonnet!;
  if (/weekly|7-day|seven/.test(t)) return LIMIT_REACHED.windowName.seven_day!;
  if (/5-hour|five.hour|session/.test(t)) return LIMIT_REACHED.windowName.five_hour!;
  if (/extra usage|overage/.test(t)) return LIMIT_REACHED.windowName.overage!;
  // ticket 1661: any other model's own cap ("You've hit your Fable limit") is named by the model.
  return modelLimitOfNotice(text) ?? LIMIT_REACHED.fallbackName;
}
/** The reached window that stays blocked longest (a weekly beats a session), from an account's last usage report. */
export function reachFromUsage(u: AccountUsage | undefined, now = Date.now(), model?: string | null): LimitReach | null {
  if (!u) return null;
  const reached = u.windows.filter((w) => isReached(w, now, model));
  if (reached.length === 0) return null;
  const top = [...reached].sort((a, b) => (b.resetsAt ?? Infinity) - (a.resetsAt ?? Infinity))[0]!;
  const only = modelOfWindow(top.id);
  return { windowId: top.id, name: windowNameOf(top.id), resetsAt: top.resetsAt, ...(only ? { model: only } : {}) };
}

/** The chat's newest limit notice, when it says reached and its reset has not passed. */
export function reachFromMessages(messages: readonly Message[], now = Date.now(), u?: AccountUsage, model?: string | null, accountId?: string | null): LimitReach | null {
  const n = latestLimit(messages);
  if (!n || n.limitStatus !== 'rejected') return null;
  // ticket 1648: a notice counts for the account the CLI that reported it was started with.
  if (n.accountId !== undefined && accountId && n.accountId !== accountId) return null;
  // The same scope rule as the usage report: the extra-usage budget alone never blocks, an Opus / Sonnet window binds only that model.
  const name = nameFromText(n.title);
  if (name === LIMIT_REACHED.windowName.overage) return null;
  // ticket 1661: a cap on one model. It binds this chat only while the chat runs on that model (or on "default", which may resolve to it); a chat
  // moved to another model is not stopped by it.
  const capped = modelLimitOfNotice(n.title, n.detail);
  if (capped && model && model !== MODELS.defaultAlias && model !== MODELS.autoAlias && !model.toLowerCase().includes(modelScopeKey(capped))) return null;
  const scoped = Object.entries(ACCOUNTS.usage.modelScoped).find(([id]) => LIMIT_REACHED.windowName[id] === name);
  if (scoped && !windowApplies(scoped[0], model)) return null;
  if (n.resetsAt !== undefined && n.resetsAt <= now) return null;
  // ticket 364: the transcript is history. It speaks only until the account itself reports something newer (any later event, allowed or not,
  // is the account's own word); with no reset time it expires like a rejection in the usage report does.
  const at = latestLimitTs(messages);
  if (u && at !== undefined && u.updatedAt > at) return null;
  // ticket 1648: the account's own reading wins. One that is newer than the notice and does not say reached (the caller reads usage first), or
  // whose windows hold no reset near the notice's, overrides it. This also repairs a notice stored before it carried an account.
  if (u && n.resetsAt !== undefined) {
    if (u.check?.ok && at !== undefined && u.check.at > at) return null;
    const resets = u.windows.flatMap((w) => (w.resetsAt !== undefined ? [w.resetsAt] : []));
    if (resets.length > 0 && !resets.some((r) => Math.abs(r - n.resetsAt!) <= ACCOUNTS.usage.resetMatchMs)) return null;
  }
  if (n.resetsAt === undefined && (at === undefined || now - at >= ACCOUNTS.usage.rejectionNoResetMs)) return null;
  // ticket 728: a real answer after the notice means sending worked (a CLI's limit failure has no reset time to expire on).
  if (at !== undefined && answeredAfter(messages, at)) return null;
  return { windowId: null, name: capped ?? nameFromText(n.title), resetsAt: n.resetsAt, ...(capped ? { model: capped } : {}) };
}

/** A good assistant reply (real text that is not itself a limit message) written after `at`. */
function answeredAfter(messages: readonly Message[], at: number): boolean {
  return messages.some((m) => m.role === 'assistant' && m.ts > at && m.parentToolUseId === undefined && m.parts.some((p) => p.type === 'text' && p.text.trim() !== '' && !isLimitText(p.text)));
}

/** When the chat's newest limit notice was written. */
function latestLimitTs(messages: readonly Message[]): number | undefined {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.parts.some((p) => p.type === 'notice' && p.kind === 'limit')) return messages[i]!.ts;
  return undefined;
}

/**
 * ticket 364: a chat that got a real answer after a rejection was reported is not blocked: sending worked. So a rejection older than the
 * chat's newest good assistant reply is dropped (the CLI's own "you've hit your limit" reply does not count as a good reply).
 */
export function settleUsage(u: AccountUsage | undefined, messages: readonly Message[]): AccountUsage | undefined {
  if (!u) return u;
  let good: number | undefined;
  for (let i = messages.length - 1; i >= 0 && good === undefined; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant') continue;
    const text = m.parts.filter((p): p is Extract<typeof p, { type: 'text' }> => p.type === 'text').map((p) => p.text).join(' ');
    if (text.trim() !== '' && !isLimitText(text)) good = m.ts;
  }
  if (good === undefined) return u;
  return { ...u, windows: u.windows.map((w) => (w.status === 'rejected' && good > (w.statusAt ?? u.updatedAt) ? { ...w, status: 'allowed' as const } : w)) };
}

export const chatReach = (u: AccountUsage | undefined, messages: readonly Message[], now = Date.now(), model?: string | null, accountId?: string | null, working = false): LimitReach | null => {
  const settled = settleUsage(u, messages);
  // ticket 1858: a chat that is working again is not blocked: a stored notice is history then (only the account's own reading still speaks).
  return reachFromUsage(settled, now, model) ?? (working ? null : reachFromMessages(messages, now, settled, model, accountId));
};

const NONE: readonly Message[] = [];

const stampHit = new WeakMap<Message, { len: number; prev: Message | undefined; id: string; ts: number; role: string; clears: boolean; lim: boolean; stamp: string }>();

const clearsLimit = (m: Message | undefined): boolean => !!m && m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.trim() !== '' && !isLimitText(p.text));
const noticeLimit = (m: Message | undefined): boolean => !!m && m.parts.some((p) => p.type === 'notice' && p.kind === 'limit');

/** Stable while a streamed sentence does not change whether a limit is reached. */
export function limitInputStamp(messages: readonly Message[]): string {
  const head = messages[0];
  const last = messages[messages.length - 1];
  if (!head || !last) return '';
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const clears = clearsLimit(last);
  const lim = noticeLimit(last);
  const hit = stampHit.get(head);
  if (hit && hit.len === len && hit.prev === prev && hit.id === last.id && hit.ts === last.ts && hit.role === last.role && hit.clears === clears && hit.lim === lim) return hit.stamp;
  const stamp = `${len}:${last.id}:${last.role}:${clears ? 1 : 0}:${lim ? 1 : 0}`;
  stampHit.set(head, { len, prev, id: last.id, ts: last.ts, role: last.role, clears, lim, stamp });
  return stamp;
}

const saysLimit = (m: Message): boolean => isLimitText(m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' '));
type ChatMessages = Readonly<Record<string, readonly Message[]>>;
let limitHeld: { latest: ChatMessages; shown: ChatMessages } | null = null;
const limitShown = new WeakMap<ChatMessages, ChatMessages>();
/**
 * ticket 1901: every chat's messages for a reader of limits only (which account has reached one): the same object while
 * streamed words are all that changed and they say nothing new about a limit, so the pickers are not drawn again on every streamed token of any chat.
 */
export function limitMessages(messages: ChatMessages): ChatMessages {
  const known = limitShown.get(messages);
  if (known) return known;
  const was = limitHeld;
  const ids = Object.keys(messages);
  const same = was !== null && ids.length === Object.keys(was.latest).length && ids.every((id) => {
    const a = was.latest[id];
    const b = messages[id]!;
    if (a === b) return true;
    const at = a ? onlyChange(a, b) : -1;
    if (!a || at < 0 || !grownWords(a[at]!, b[at]!)) return false;
    // The words count only for whether they are a real answer (see `answeredAfter` and `settleUsage`).
    return clearsLimit(a[at]) === clearsLimit(b[at]) && saysLimit(a[at]!) === saysLimit(b[at]!);
  });
  const shown = same ? was.shown : messages;
  limitHeld = { latest: messages, shown };
  limitShown.set(messages, shown);
  return shown;
}

/** The limit state of a chat's account (usage and the chat's own notice), re-checked on the limit tick so it clears itself at the reset. */
export function useChatLimit(sessionId: string | null): { reach: LimitReach | null; account: Profile | null; now: number } {
  const stamp = useIdx((s) => limitInputStamp(sessionId ? s.messages[sessionId] ?? NONE : NONE));
  const store = useIdxStore();
  const messages = useMemo(() => {
    void stamp;
    return sessionId ? store.getState().messages[sessionId] ?? NONE : NONE;
  }, [stamp, sessionId, store]);
  const profileId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId ?? null : null));
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const model = useIdx((s) => (sessionId ? s.sessions[sessionId]?.model ?? null : null));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const now = useNow(AGENT_ACTIVITY.limitTickMs);
  return { reach: chatReach(usage, messages, now, model, profileId, working), account, now };
}

/** The quiet sidebar tooltip for a chat's dot when its account has reached a limit; undefined otherwise. */
export function useLimitTip(profileId: string | null | undefined, model?: string | null, sessionId?: string | null): string | undefined {
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const now = useNow(AGENT_ACTIVITY.limitTickMs);
  // ticket 897: a chat the host will continue at the reset says so ("Waiting for Claude limit · resumes 3:30 PM").
  const wait = useIdx((s) => (sessionId ? s.resumeAt[sessionId] : undefined));
  if (wait?.state === 'waiting') return LIMIT_CARD.copy.waiting(CLI_MARK.names[wait.kind as keyof typeof CLI_MARK.names] ?? wait.kind, whenText(wait.at, now));
  const reach = reachFromUsage(usage, now, model);
  return reach ? LIMIT_REACHED.copy.dotTip(reach.name, reach.resetsAt !== undefined ? whenText(reach.resetsAt, now) : null) : undefined;
}

/** Other accounts this chat may switch to by hand: the same agent, a sign-in (never a metered key). Never automatic. */
export function switchTargets(profiles: readonly Profile[], current: Profile | undefined, signInOnly = false): Profile[] {
  if (!current) return [];
  const agent = kindInfo(current).agent;
  return profiles.filter((p) => p.id !== current.id && p.available !== false && kindInfo(p).agent === agent && (!signInOnly || kindInfo(p).signIn));
}

/** "Notify me when it resets" choices made this run: key -> the reset time the reminder was set for. */
type Reminder = Parameters<ReturnType<typeof preload>['setReminder']>[0];
export const useLimitReminders = create<{ at: Record<string, number>; reminders: Record<string, Reminder>; mark(key: string, at: number, reminder?: Reminder): void; clear(key: string): void }>((set) => ({
  at: {},
  reminders: {},
  mark: (key, at, reminder) => set((s) => ({ at: { ...s.at, [key]: at }, reminders: reminder ? { ...s.reminders, [key]: reminder } : s.reminders })),
  clear: (key) => set((s) => { const { [key]: _gone, ...at } = s.at; const { [key]: _old, ...reminders } = s.reminders; return { at, reminders }; }),
}));

// ticket 1864: a reading shows room before the reset time (a manual limit reset): "tell me" is told now, once.
useAccountMeta.subscribe((next, prev) => {
  if (next.usage === prev.usage) return;
  const { reminders, clear } = useLimitReminders.getState();
  for (const [key, r] of Object.entries(reminders)) {
    const id = Object.keys(next.usage).find((a) => reminderKey(a) === key);
    const usage = id ? next.usage[id] : undefined;
    if (!id || !usage || !limitRoomAgain(prev.usage[id], usage, Date.now())) continue;
    clear(key);
    void preload().setReminder({ ...r, at: Date.now() + LIMIT_REACHED.copy.earlyReminderMs });
  }
});
export const reminderKey = (profileId: string): string => `limit:${profileId}`;

/** Send while a limit is reached sets this reminder and does not send the draft. */
export async function armLimitReminder(p: { profileId: string; accountLabel: string; windowName: string; resetsAt: number; projectId: string; sessionId: string }): Promise<boolean> {
  const key = reminderKey(p.profileId);
  if (useLimitReminders.getState().at[key] === p.resetsAt) return true;
  const reminder = {
    key, at: p.resetsAt, title: LIMIT_REACHED.copy.notifyTitle(p.accountLabel), body: LIMIT_REACHED.copy.notifyBody(p.windowName),
    projectId: p.projectId, sessionId: p.sessionId,
  };
  const ok = await preload().setReminder(reminder);
  if (ok) useLimitReminders.getState().mark(key, p.resetsAt, reminder);
  return ok;
}
