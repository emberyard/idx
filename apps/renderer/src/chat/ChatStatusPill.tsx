import { CHAT_PILL, type ChatPillState } from '#config';
import { useChatLimit } from '../accounts/limit';
import { cn } from '../lib/cn';
import { useIdxOr } from '../store/context';
import { StatusGlyph, Tooltip, type GlyphKind } from '../ui';

/**
 * ticket 1183 (R2-02): the header pill says a state only when the chat needs you: Needs you, Failed, or Limit (its account has reached a plan limit and
 * it is not running). Working and Done say nothing here (the live line and the transcript do). It follows the real chat state: a chat stopped at a
 * limit was a green "Done" while its banner said "Action needed from you".
 */
const BY_STATUS: Readonly<Record<string, ChatPillState>> = { needs_you: 'needs_you', error: 'error' };
export function pillState(status: string | undefined, limited = false): ChatPillState | null {
  const own = status !== undefined ? BY_STATUS[status] ?? null : null;
  return own ?? (limited && status !== 'working' ? 'limit' : null);
}

/**
 * ticket 1172 meaning map: Working is ink (no hue; the turning loader says it), Needs you is `attn`, Error is `danger`, Done is `ok`. Each text
 * colour is the `-text` variant of its hue, measured 4.5:1 on its own surface in both themes (tokens contrast PAIRS).
 */
const TONE: Record<ChatPillState, string> = {
  working: 'bg-overlay-hover text-foreground',
  needs_you: 'bg-attn-surface text-attn-text',
  limit: 'bg-attn-surface text-attn-text',
  error: 'bg-danger-surface text-danger-text',
  done: 'bg-ok-surface text-ok-text',
};
/** The same mark the chat wears in the sidebar, the pinned group and the palette (StatusGlyph), so one state is one mark everywhere. */
export const PILL_GLYPH: Record<ChatPillState, GlyphKind> = { working: 'working', needs_you: 'approval', limit: 'limit', error: 'error', done: 'done' };

/** The state the pill would show (null = no pill), for a sibling that must not show beside it. */
export function usePillState(sessionId: string | null): ChatPillState | null {
  const session = useIdxOr((s) => (sessionId ? s.sessions[sessionId] : undefined), undefined);
  const { reach } = useChatLimit(sessionId);
  return pillState(session?.status, reach !== null);
}

/** ticket 1158: Working / Needs you / Error / Done in the chat header. The words carry the meaning, the hue only backs them. */
export function ChatStatusPill({ sessionId, className }: { sessionId: string | null; className?: string | undefined }) {
  const session = useIdxOr((s) => (sessionId ? s.sessions[sessionId] : undefined), undefined);
  // The same answer as the limit banner under the header (account usage, else the chat's own limit notice), so the two never disagree.
  const { reach } = useChatLimit(sessionId);
  const limitTip = reach ? `${reach.name} limit reached` : undefined;
  const state = pillState(session?.status, reach !== null);
  if (!state) return null;
  const pill = (
    <span data-testid="chat-status-pill" data-state={state} aria-description={state === 'limit' && limitTip ? limitTip : undefined} data-glyph-kind={PILL_GLYPH[state]} className={cn('inline-flex h-pill shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-caption font-medium', TONE[state], className)}>
      <span aria-hidden className="inline-flex"><StatusGlyph kind={PILL_GLYPH[state]} label={CHAT_PILL.label[state]} /></span>
      {CHAT_PILL.label[state]}
    </span>
  );
  return state === 'limit' && limitTip ? <Tooltip label={limitTip} className="shrink-0">{pill}</Tooltip> : pill;
}
