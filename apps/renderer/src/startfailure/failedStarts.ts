import { create } from 'zustand';
import { AGENT_CHOICE_LABEL, DEFAULT_PROFILE_ID } from '#config';
import { START_FAILURE, type StartFailureKind } from '@idx/protocol/config-start-failure';
import type { Profile } from '../host/rpc';
import { agentChoiceOf, canStartInTerminal, isMetered } from '../store/profiles';
import { usePrefs, type LastWorking } from '../theme/prefs';

/**
 * ticket 531: chats whose start or resume failed and has not worked since. Memory only (a relaunch makes every chat a plain
 * draft again). New chat reads it so it never reopens a CLI that just failed.
 */
export interface FailedStart { sessionId: string; profileId: string; projectId: string | null; kind: StartFailureKind }
interface FailedStartsState { bySession: Record<string, FailedStart> }
export const useFailedStarts = create<FailedStartsState>(() => ({ bySession: {} }));

export function noteStartFailure(f: FailedStart): void {
  const cur = useFailedStarts.getState().bySession[f.sessionId];
  if (cur && cur.profileId === f.profileId && cur.kind === f.kind) return;
  useFailedStarts.setState((s) => ({ bySession: { ...s.bySession, [f.sessionId]: f } }));
}
export function clearStartFailure(sessionId: string): void {
  if (!(sessionId in useFailedStarts.getState().bySession)) return;
  useFailedStarts.setState((s) => { const { [sessionId]: _gone, ...rest } = s.bySession; return { bySession: rest }; });
}
/** The failure of one chat, if its start has not worked since. */
export const failureOf = (sessionId: string | null | undefined): FailedStart | undefined => (sessionId ? useFailedStarts.getState().bySession[sessionId] : undefined);

/** A start or resume that really worked: the account, surface and mode New chat falls back to. Also clears the chat's failure. */
export function markWorking(w: { sessionId?: string; profileId: string; surface: 'chat' | 'terminal'; mode?: string | null }): void {
  if (w.sessionId) clearStartFailure(w.sessionId);
  for (const f of Object.values(useFailedStarts.getState().bySession)) if (f.profileId === w.profileId) clearStartFailure(f.sessionId); // the account works now: no failure of it stands
  const prefs = usePrefs.getState();
  const cur = prefs.lastWorking;
  const next: LastWorking = { profileId: w.profileId, surface: w.surface, mode: w.mode ?? cur?.mode ?? null };
  if (cur && cur.profileId === next.profileId && cur.surface === next.surface && cur.mode === next.mode) return;
  prefs.update({ lastWorking: next });
}

export interface Recovery { profileId: string; surface: 'chat' | 'terminal' | undefined; mode: string | null; note: string }

/**
 * ticket 531: what a fresh draft starts on when the account it would normally open on has a failed start nobody fixed.
 * The last WORKING account and surface; none yet (or it failed too) -> the default account. Null = nothing failed, change nothing.
 */
export function recoverDraft(profiles: readonly Profile[], wantedProfileId: string | null): Recovery | null {
  if (!wantedProfileId) return null;
  const failed = Object.values(useFailedStarts.getState().bySession);
  if (!failed.some((f) => f.profileId === wantedProfileId)) return null;
  const bad = new Set(failed.map((f) => f.profileId));
  const usable = (id: string | null | undefined): Profile | undefined => { const p = profiles.find((x) => x.id === id); return p && !bad.has(p.id) && !isMetered(p) ? p : undefined; };
  const last = usePrefs.getState().lastWorking;
  const worked = usable(last?.profileId);
  const pick = worked ?? usable(usePrefs.getState().defaultProfileId) ?? usable(DEFAULT_PROFILE_ID) ?? profiles.find((p) => p.provider === 'claude' && usable(p.id));
  if (!pick) return null;
  const failedName = AGENT_CHOICE_LABEL[agentChoiceOf(profiles.find((p) => p.id === wantedProfileId) ?? pick)];
  const usedName = AGENT_CHOICE_LABEL[agentChoiceOf(pick)];
  const surface = worked && last?.surface === 'terminal' && canStartInTerminal(pick) ? 'terminal' as const : undefined;
  return { profileId: pick.id, surface, mode: worked ? last?.mode ?? null : null, note: worked ? START_FAILURE.copy.newChatNote(failedName, usedName) : START_FAILURE.copy.newChatNoteDefault(failedName, usedName) };
}

/**
 * ticket 531: a Start that failed before any chat existed (the CLI is missing, the account is not signed in): the Start card shows
 * the failure screen. One message for the draft in front; cleared by the next attempt, by a new draft, and when the card closes.
 */
export const useDraftStartFailure = create<{ message: string | null }>(() => ({ message: null }));
export const setDraftStartFailure = (message: string | null): void => { if (useDraftStartFailure.getState().message !== message) useDraftStartFailure.setState({ message }); };
