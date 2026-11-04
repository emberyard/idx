import type { Session } from '../host/rpc';
import type { ChatAttention } from '../store/attention';
import type { GlyphKind } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { glyphFor } from './status';
import { ATTENTION_STATE } from '#config';

/*
 * ticket 887: the dot of a sidebar chat row, as one pure mapping. A chat that needs the person must never wear the grey idle dot:
 * a request, a question, an error, a start that failed and an account at its limit each get their own shape (colour only backs it up).
 * Working and idle stay calm and distinct. Nothing here orders anything.
 */
export interface RowDotFacts {
  status: Session['status'];
  attn: Pick<ChatAttention, 'state' | 'reason'>;
  /** Glyph of the most serious waiting request (chat/risk glyphOfRisk), if any. */
  riskGlyph: GlyphKind | null;
  unread: boolean;
  /** The start or resume of this chat failed and has not worked since (startfailure/failedStarts). */
  startFailed: boolean;
  /** Words for a chat whose account has reached a plan limit; undefined when none. */
  limitTip: string | undefined;
  failedLabel: string;
}
export interface RowDot { kind: GlyphKind; label: string; /** True when the dot means "this needs you". */ blocker: boolean }

const QUIET: readonly GlyphKind[] = ['idle', 'done', 'unread'];

export function rowDot(f: RowDotFacts): RowDot {
  const base = glyphFor(f.status, f.unread);
  const look = lookOf(f.attn);
  if (f.attn.state === 'needs_you') {
    const kind = f.attn.reason === 'approve' && f.riskGlyph ? f.riskGlyph : look.glyph;
    return { kind, label: base.label, blocker: true };
  }
  // The host says the chat waits but the Needs you list has not caught up yet: still a blocker, never the idle dot.
  if (f.status === 'needs_you') return { kind: 'approval', label: base.label, blocker: true };
  if (f.status === 'error') return { kind: 'error', label: base.label, blocker: true };
  if (f.startFailed) return { kind: 'error', label: f.failedLabel, blocker: true };
  const kind = look.glyph;
  const label = f.attn.state === 'new_reply' ? ATTENTION_STATE.states.new_reply.word : base.label;
  if (f.limitTip && QUIET.includes(kind)) return { kind: 'limit', label: f.limitTip, blocker: true };
  return { kind, label, blocker: false };
}
