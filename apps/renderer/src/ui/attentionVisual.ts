import type { AttentionReasonId, AttentionStateId } from '#config';
import type { GlyphKind } from './StatusGlyph';

/**
 * ticket 617 / ticket 630: the ONE state -> visual map. Every surface that draws a chat's attention state reads this, so a re-map (new tokens,
 * new shapes) is one edit here. Only needs_you reasons are amber or red; the rest are neutral. `rail` is the hairline at a row's left edge.
 */
export interface AttentionLook { glyph: GlyphKind; rail?: string; text?: string }
export const ATTENTION_VISUAL: { state: Readonly<Record<Exclude<AttentionStateId, 'needs_you'>, AttentionLook>>; reason: Readonly<Record<AttentionReasonId, AttentionLook>> } = {
  state: {
    running: { glyph: 'running' },
    parked: { glyph: 'idle' },
    new_reply: { glyph: 'unread' },
    quiet: { glyph: 'idle' },
  },
  reason: {
    approve: { glyph: 'approval', rail: 'bg-warning-foreground', text: 'text-warning-foreground' },
    answer: { glyph: 'answer', rail: 'bg-warning-foreground', text: 'text-warning-foreground' },
    stuck: { glyph: 'approval-safe', rail: 'bg-warning-foreground', text: 'text-warning-foreground' },
    failing: { glyph: 'approval-safe', rail: 'bg-warning-foreground', text: 'text-warning-foreground' },
    error: { glyph: 'error', rail: 'bg-error-foreground', text: 'text-error-foreground' },
  },
};
export const lookOf = (a: { state: AttentionStateId; reason: AttentionReasonId | null }): AttentionLook =>
  a.state === 'needs_you' && a.reason ? ATTENTION_VISUAL.reason[a.reason] : ATTENTION_VISUAL.state[a.state === 'needs_you' ? 'quiet' : a.state];
