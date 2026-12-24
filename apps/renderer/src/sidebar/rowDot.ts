import type { Session } from '../host/rpc';
import type { ChatAttention } from '../store/attention';
import type { GlyphKind } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { glyphFor } from './status';
import { ATTENTION_STATE, CHAT_PILL } from '#config';
import { isLimitText } from '../accounts/limitText';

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
  /** Stored error text. A retryable host error (overloaded, network) is Stopped, not Failed. */
  lastError?: string | null;
}
export interface RowDot { kind: GlyphKind; label: string; /** True when the dot means "this needs you". */ blocker: boolean; /** Ink ring: the chat stopped and can be tried again. */ hollow?: boolean }

export function rowDot(f: RowDotFacts): RowDot {
  const base = glyphFor(f.status === 'needs_you' ? 'idle' : f.status, f.unread, f.lastError); // ticket 755: the status word alone never says Needs you
  const look = lookOf(f.attn);
  // ticket 1328: a chat stopped at a usage limit is not a failure. Its row wears the amber "needs you" mark and says Limit reached, the header pill's words.
  if (f.status === 'error' && isLimitText(f.lastError)) return { kind: 'limit', label: CHAT_PILL.label.limit, blocker: f.attn.state === 'needs_you' };
  if (f.attn.state === 'needs_you') {
    const kind = f.attn.reason === 'approve' && f.riskGlyph ? f.riskGlyph : look.glyph;
    // ticket 1954: the status word was passed as idle above, so say Needs you here (the mark read "Nothing running"); a failed chat keeps Failed.
    return { kind, label: f.status === 'error' ? base.label : ATTENTION_STATE.states.needs_you.word, blocker: true };
  }
  // ticket 755: only the Needs you rule (attn above, from store/needsYou.ts) makes a row a blocker. A status left behind with nothing to act on
  // (a needs_you with no request, an error you already dismissed) is not counted anywhere, so its row is not loud either: an error keeps
  // its shape (how the chat ended), a stale needs_you is a plain idle row.
  if (f.status === 'error') return base.hollow ? { kind: 'idle', label: base.label, blocker: false, hollow: true } : { kind: 'error', label: base.label, blocker: false };
  if (f.startFailed) return { kind: 'error', label: f.failedLabel, blocker: true };
  const kind = look.glyph;
  // ticket 1399: an idle chat whose own agents still run reads Working (its row is not Ready while work it started goes on).
  const label = f.attn.state === 'new_reply' ? ATTENTION_STATE.states.new_reply.word : f.attn.state === 'running' && f.status !== 'working' ? ATTENTION_STATE.states.running.word : base.label;
  // Ticket 1183 (R3-25): a plan limit is one fact (footer meter and header pill). It does not paint a dot on every chat row.
  void f.limitTip;
  return { kind, label, blocker: false };
}
