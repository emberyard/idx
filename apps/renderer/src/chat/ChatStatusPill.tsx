import { CHAT_PILL, stopIsRetryable, type ChatPillState } from '#config';
import { STATUS_RULE, statusIdForSession } from '@idx/tokens';
import { isLimitText, useChatLimit } from '../accounts/limit';
import { cn } from '../lib/cn';
import { useIdxOr } from '../store/context';
import { StatusGlyph, Tooltip, type GlyphKind } from '../ui';

/**
 * ticket 1183 (R2-02): the header pill says a state only when the chat needs you: Needs you, Failed, or Limit (its account has reached a plan limit and
 * it is not running). Working and Done say nothing here (the live line and the transcript do). It follows the real chat state: a chat stopped at a
 * limit was a green "Done" while its banner said "Action needed from you".
 */
const BY_STATUS: Readonly<Record<string, ChatPillState>> = { needs_you: 'needs_you', error: 'error' };
/** ticket 1328: `limitStop` is a chat whose stored error is the agent's own "you've hit your limit": that is Limit reached (amber), never Failed (red). */
export function pillState(status: string | undefined, limited = false, limitStop = false): ChatPillState | null {
  if (status === 'error' && limitStop) return 'limit';
  const own = status !== undefined ? BY_STATUS[status] ?? null : null;
  return own ?? (limited && status !== 'working' ? 'limit' : null);
}

/**
 * ticket 1172 meaning map: Working is ink (no hue; the turning loader says it), Needs you is `attn`, Error is `danger`, Done is `ok`. Each text
 * colour is the `-text` variant of its hue, measured 4.5:1 on its own surface in both themes (tokens contrast PAIRS).
 */
const TONE: Record<ChatPillState, string> = {
  working: STATUS_RULE.running.className,
  needs_you: STATUS_RULE.waiting.className,
  limit: STATUS_RULE.waiting.className,
  error: STATUS_RULE.failed.className,
  done: STATUS_RULE.done.className,
};
/** The same mark the chat wears in the sidebar, the pinned group and the palette (StatusGlyph), so one state is one mark everywhere. */
export const PILL_GLYPH: Record<ChatPillState, GlyphKind> = { working: 'working', needs_you: 'approval', limit: 'limit', error: 'error', done: 'done' };

/** The state the pill would show (null = no pill), for a sibling that must not show beside it. */
export function usePillState(sessionId: string | null): ChatPillState | null {
  const session = useIdxOr((s) => (sessionId ? s.sessions[sessionId] : undefined), undefined);
  const { reach } = useChatLimit(sessionId);
  return pillState(session?.status, reach !== null, isLimitText(session?.lastError));
}

/** ticket 1158: Working / Needs you / Error / Done in the chat header. The words carry the meaning, the hue only backs them. */
export function ChatStatusPill({ sessionId, className }: { sessionId: string | null; className?: string | undefined }) {
  const session = useIdxOr((s) => (sessionId ? s.sessions[sessionId] : undefined), undefined);
  // The same answer as the limit banner under the header (account usage, else the chat's own limit notice), so the two never disagree.
  const { reach } = useChatLimit(sessionId);
  const limitTip = reach ? `${reach.name} limit reached` : undefined;
  const state = pillState(session?.status, reach !== null, isLimitText(session?.lastError));
  if (!state) return null;
  const retryable = state === 'error' && !!session?.lastError && stopIsRetryable(session.lastError);
  const id = retryable ? statusIdForSession('error', true) : state === 'error' ? statusIdForSession('error', false) : state === 'needs_you' ? statusIdForSession('needs_you') : state === 'done' ? statusIdForSession('done') : state === 'working' ? statusIdForSession('working') : null;
  const word = id ? STATUS_RULE[id].label : CHAT_PILL.label[state];
  const tone = id ? STATUS_RULE[id].className : TONE[state];
  const glyph = retryable ? 'idle' as const : PILL_GLYPH[state];
  const pill = (
    <span data-testid="chat-status-pill" data-state={retryable ? 'stopped' : state} aria-description={state === 'limit' && limitTip ? limitTip : undefined} data-glyph-kind={glyph} className={cn('inline-flex h-pill shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-caption font-medium', tone, className)}>
      <span aria-hidden className="inline-flex"><StatusGlyph kind={glyph} hollow={retryable} label={word} /></span>
      {word}
    </span>
  );
  return state === 'limit' && limitTip ? <Tooltip label={limitTip} className="shrink-0">{pill}</Tooltip> : pill;
}
