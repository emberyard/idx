import { STOPPED_ASK } from '#config';
import type { Permission, PermissionAnswerExtra, PermissionDecision } from '../host/rpc';
import type { IdxState } from '../store/store';
import { useIdx } from '../store/context';
import { toolSummary } from './tools';

/**
 * ticket 371: a request (question, plan, approval, MCP input) whose chat is not running cannot be answered in place: its process is gone.
 * This is the one place that decides "stopped" and words the answer that goes as the next message after the one-click Resume.
 */
const T = STOPPED_ASK.text;
const clip = (s: string): string => (s.length > STOPPED_ASK.quoteMaxChars ? `${s.slice(0, STOPPED_ASK.quoteMaxChars)}…` : s);

/** Stopped = the live list is known and this chat's CLI is not in it. Unknown (not loaded yet) is never "stopped". */
export const isChatStopped = (s: Pick<IdxState, 'live' | 'liveKnown' | 'sessions'>, sessionId: string): boolean => {
  const session = s.sessions[sessionId];
  // ticket 416: a chat held by a terminal tab runs in that tab's CLI, not in the app's own driver: it is not "stopped" (the Needs you rail
  // said "Stopped · approval" for a terminal chat that was simply waiting at its dialog).
  return s.liveKnown && s.live[sessionId] !== true && session !== undefined && session.kind !== 'shell' && session.handoff === undefined;
};

/** `stopped` for the card's wording, `resuming` while the resume + send is in flight. */
export function useStoppedChat(sessionId: string): { stopped: boolean; resuming: boolean } {
  const stopped = useIdx((s) => isChatStopped(s, sessionId));
  const resuming = useIdx((s) => (s.sending[sessionId] ?? 0) > 0);
  return { stopped, resuming };
}

/** Which of the rail's words a waiting request gets when its chat is stopped. */
export const stoppedRailLabel = (kind: 'permission' | 'question' | 'error' | 'done'): string | null =>
  kind === 'question' ? STOPPED_ASK.copy.railQuestion : kind === 'permission' ? STOPPED_ASK.copy.railApproval : null;

/** The answer as the next message: the request quoted, then what you chose. */
export function stoppedAnswerText(p: Permission, decision: PermissionDecision, extra: PermissionAnswerExtra = {}): string {
  if (p.elicitation) {
    const e = extra.elicitation;
    const who = p.elicitation.serverName;
    if (e?.action === 'accept') {
      const lines = Object.entries(e.content ?? {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
      return clip(T.form(who, `here it is.${lines.length ? `\n${lines.join('\n')}` : ''}`));
    }
    return T.form(who, e?.action === 'cancel' ? 'I closed it without answering.' : 'I decline to answer.');
  }
  if (p.tool === 'AskUserQuestion' || p.isQuestion === true) {
    const answers = extra.answers ?? {};
    const entries = Object.entries(answers);
    if (decision === 'deny' || entries.length === 0) return T.tool('answer your question', `I would rather not answer it.${extra.message ? T.because(clip(extra.message)) : ''}`);
    return entries.map(([q, a]) => T.question(clip(q), Array.isArray(a) ? a.join(', ') : a)).join('\n');
  }
  if (p.tool === 'ExitPlanMode') {
    if (decision === 'allow') return T.plan(`${T.planApproved}${extra.mode ? ` (switch to ${extra.mode} mode)` : ''}`);
    return T.plan(`${T.planKeep}${extra.message ? T.because(clip(extra.message)) : ''}`);
  }
  const what = clip(`${p.title ?? `${p.displayName ?? p.tool}: ${toolSummary(p.tool, p.input)}`}`);
  if (decision === 'deny') return T.tool(what, `${T.toolDenied}${extra.message ? T.because(clip(extra.message)) : ''}`);
  return T.tool(what, T.toolAllowed);
}
