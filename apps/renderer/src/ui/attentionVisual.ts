import type { AttentionReasonId, AttentionStateId } from '#config';
import type { GlyphKind } from './StatusGlyph';

/**
 * ticket 617 / ticket 630: the ONE state -> visual map. Every surface that draws a chat's attention state reads this, so a re-map (new tokens,
 * new shapes) is one edit here. Only needs_you reasons are amber or red; the rest are neutral. `rail` is the hairline at a row's left edge.
 * ticket 1172: the colours are the meaning tokens (packages/tokens): amber = `attn` (waits on you, whatever for), red = `danger` (a failure). A failed chat is red
 * with its cross and is never also amber.
 */
export interface AttentionLook { glyph: GlyphKind; rail?: string; text?: string }
export const ATTENTION_VISUAL: { state: Readonly<Record<Exclude<AttentionStateId, 'needs_you'>, AttentionLook>>; reason: Readonly<Record<AttentionReasonId, AttentionLook>> } = {
  state: {
    running: { glyph: 'running' },
    snoozed: { glyph: 'idle' },
    parked: { glyph: 'idle' },
    new_reply: { glyph: 'unread' },
    quiet: { glyph: 'idle' },
  },
  reason: {
    approve: { glyph: 'approval', rail: 'bg-attn', text: 'text-attn-text' },
    answer: { glyph: 'answer', rail: 'bg-attn', text: 'text-attn-text' },
    stuck: { glyph: 'approval-safe', rail: 'bg-attn', text: 'text-attn-text' },
    failing: { glyph: 'approval-safe', rail: 'bg-attn', text: 'text-attn-text' },
    error: { glyph: 'error', rail: 'bg-danger', text: 'text-danger-text' },
  },
};
export const lookOf = (a: { state: AttentionStateId; reason: AttentionReasonId | null }): AttentionLook =>
  a.state === 'needs_you' && a.reason ? ATTENTION_VISUAL.reason[a.reason] : ATTENTION_VISUAL.state[a.state === 'needs_you' ? 'quiet' : a.state];
