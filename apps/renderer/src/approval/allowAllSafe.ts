import type { Permission } from '../host/rpc';
import { isToolApproval } from '../chat/liveStatus';
import { isSeriousRequest, permissionDanger } from '../chat/PermissionCard';
import { isChatStopped } from '../chat/stoppedAsk';
import { waitingChats } from '../store/needsYou';
import type { IdxState } from '../store/store';

/*
 * IDX-1163 lane D: what "Allow all safe" may allow. The rule is deliberately narrow (see ALLOW_ALL_SAFE in config-allow-all-safe.ts):
 * a request is safe only when the host judge rated it `safe`. No rating is NOT safe. High never is.
 */

type Facts = Pick<IdxState, 'sessions' | 'attention' | 'permissions' | 'pendingArchive' | 'live' | 'liveKnown'>;

/** One request on its own: rated safe, a plain tool approval, not held, nothing serious about it, its chat running and not in a terminal. */
export function isSafePermission(state: Facts, p: Permission): boolean {
  if (p.risk?.level !== 'safe') return false;
  if (p.held) return false;
  if (p.resolvedAs !== undefined) return false;
  if (!isToolApproval(p) || p.tool === 'ExitPlanMode') return false;
  if (isSeriousRequest(p, permissionDanger(p))) return false;
  const session = state.sessions[p.sessionId];
  if (!session || session.handoff !== undefined || isChatStopped(state, p.sessionId)) return false;
  return true;
}

/**
 * Every waiting chat's NEWEST request, when that request is safe and the chat waits on a request (not on an error, a question or a prompt).
 * Oldest waiting first (the Needs you order). A newer unsafe request in a chat hides that chat's older safe ones.
 */
export function safeRequests(state: Facts): Permission[] {
  const out: Permission[] = [];
  for (const w of waitingChats(state)) {
    if (w.cause !== 'permission') continue;
    const newest = w.requests[0];
    if (newest && isSafePermission(state, newest)) out.push(newest);
  }
  return out;
}
