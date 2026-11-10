import { CHAT_PILL, type ChatPillState } from '#config';
import { cn } from '../lib/cn';
import { useIdxOr } from '../store/context';
import { StatusGlyph, type GlyphKind } from '../ui/StatusGlyph';

/** ticket 1158: the chat's state for the header pill, from the host's status. An idle chat shows no pill. */
const BY_STATUS: Readonly<Record<string, ChatPillState>> = { working: 'working', needs_you: 'needs_you', error: 'error', done: 'done' };
export function pillState(status: string | undefined): ChatPillState | null {
  return status !== undefined ? BY_STATUS[status] ?? null : null;
}

/**
 * ticket 1172 meaning map: Working is ink (no hue; the turning loader says it), Needs you is `attn`, Error is `danger`, Done is `ok`. Each text
 * colour is the `-text` variant of its hue, measured 4.5:1 on its own surface in both themes (tokens contrast PAIRS).
 */
const TONE: Record<ChatPillState, string> = {
  working: 'bg-overlay-hover text-foreground',
  needs_you: 'bg-attn-surface text-attn-text',
  error: 'bg-danger-surface text-danger-text',
  done: 'bg-ok-surface text-ok-text',
};
/** The same mark the chat wears in the sidebar, the pinned group and the palette (StatusGlyph), so one state is one mark everywhere. */
const MARK: Record<ChatPillState, GlyphKind> = { working: 'working', needs_you: 'approval', error: 'error', done: 'done' };

/** ticket 1158: Working / Needs you / Error / Done in the chat header. The words carry the meaning, the hue only backs them. */
export function ChatStatusPill({ sessionId, className }: { sessionId: string | null; className?: string | undefined }) {
  const state = useIdxOr((s) => (sessionId ? pillState(s.sessions[sessionId]?.status) : null), null);
  if (!state) return null;
  return (
    <span data-testid="chat-status-pill" data-state={state} data-glyph-kind={MARK[state]} className={cn('inline-flex h-pill shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-caption font-medium', TONE[state], className)}>
      <span aria-hidden className="inline-flex"><StatusGlyph kind={MARK[state]} label={CHAT_PILL.label[state]} /></span>
      {CHAT_PILL.label[state]}
    </span>
  );
}
