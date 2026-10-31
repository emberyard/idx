import type { AttentionReasonId, AttentionStateId } from '#config';
import type { GlyphKind } from './StatusGlyph';

/**
 * ticket 617 / ticket 630: the ONE state -> visual map. Every surface that draws a chat's attention state reads this, so a re-map (new tokens,
 * new shapes) is one edit here. Only needs_you reasons are amber or red; the rest are neutral. `rail` is the hairline at a row's left edge.
 * ticket 636: the colours are the attention tokens (`--idx-attn-*`, packages/tokens): amber = attn-needs, red = attn-error.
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
    approve: { glyph: 'approval', rail: 'bg-attn-needs', text: 'text-attn-needs-foreground' },
    answer: { glyph: 'answer', rail: 'bg-attn-needs', text: 'text-attn-needs-foreground' },
    stuck: { glyph: 'approval-safe', rail: 'bg-attn-needs', text: 'text-attn-needs-foreground' },
    failing: { glyph: 'approval-safe', rail: 'bg-attn-needs', text: 'text-attn-needs-foreground' },
    error: { glyph: 'error', rail: 'bg-attn-error', text: 'text-attn-error-foreground' },
  },
};
export const lookOf = (a: { state: AttentionStateId; reason: AttentionReasonId | null }): AttentionLook =>
  a.state === 'needs_you' && a.reason ? ATTENTION_VISUAL.reason[a.reason] : ATTENTION_VISUAL.state[a.state === 'needs_you' ? 'quiet' : a.state];
