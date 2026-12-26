import type { AttentionReasonId, AttentionStateId } from '#config';
import { CARD_RAIL, type ColorRole, STATE_IDS, STATE_MARK, type StateId } from '@idx/tokens';
import type { CSSProperties } from 'react';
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
    quiet: { glyph: 'approval', rail: 'bg-attn', text: 'text-attn-text' },
    unsent: { glyph: 'approval', rail: 'bg-attn', text: 'text-attn-text' },
    error: { glyph: 'error', rail: 'bg-danger', text: 'text-danger-text' },
  },
};
export const lookOf = (a: { state: AttentionStateId; reason: AttentionReasonId | null }): AttentionLook =>
  a.state === 'needs_you' && a.reason ? ATTENTION_VISUAL.reason[a.reason] : ATTENTION_VISUAL.state[a.state === 'needs_you' ? 'quiet' : a.state];

/**
 * ticket 2027: which of the one state marks (`STATE_MARK`, words `WORDS.state`) a chat wears, for the header pill, its bar and a list row's rail.
 * The order is `STATE_IDS`: what waits on you, then a failure, then "runs without asking", then working, then a new reply.
 */
export function stateOf(a: { state: AttentionStateId; reason: AttentionReasonId | null }, bypass = false): StateId {
  if (a.state === 'needs_you') return a.reason === 'error' ? 'failed' : 'needs';
  if (bypass) return 'bypass';
  return a.state === 'running' ? 'working' : a.state === 'new_reply' ? 'reply' : 'quiet';
}

/** A rail: the bar at the left edge of a row or a card, named by a chat state or by what the card is (`CARD_RAIL`: low, medium, high, ask, plan, unsent, failed, checks, waits). */
export type RailTone = StateId | keyof typeof CARD_RAIL;
const RAILS: Readonly<Record<RailTone, ColorRole | null>> = {
  ...(Object.fromEntries(STATE_IDS.map((id) => [id, STATE_MARK[id].rail])) as Record<StateId, ColorRole | null>),
  ...CARD_RAIL,
};
/** Spread on the element that carries the rail (styles.css `[data-rail]`). A tone with no rail gives nothing. */
export function railProps(tone: RailTone | undefined, style?: CSSProperties): { 'data-rail'?: RailTone; style?: CSSProperties } {
  const role = tone ? RAILS[tone] : null;
  if (!tone || !role) return style ? { style } : {};
  return { 'data-rail': tone, style: { ...style, '--rail': `var(--idx-${role})` } as CSSProperties };
}
