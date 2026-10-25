import { NEEDS_YOU, STATUS_HINTS } from '#config';
import { Badge } from './Badge';
import { Check, X } from 'lucide-react';
export type GlyphKind = 'working' | 'approval' | 'input' | 'plan' | 'done' | 'error' | 'idle';

/**
 * ticket 382 visual language: status is told by SHAPE (and motion), colour only backs it up, so two glyphs never differ by hue alone.
 *   idle      small filled dot (neutral)          done   check mark
 *   working   spinning open ring (static arc when motion is reduced)
 *   approval / input / plan   filled diamond: something waits for you
 *   error     cross
 *   stopped   (`hollow`, ticket 232) an empty ring: the chat's process is not running
 * Every glyph sits in the same `icon-status` box so rows line up whatever the state.
 */
const shape: Record<GlyphKind, string> = {
  idle: 'size-1.5 rounded-full bg-status-idle',
  working: 'size-2.5 rounded-full border-2 border-status-working border-t-transparent animate-spin',
  approval: 'size-2 rotate-45 bg-status-approval',
  input: 'size-2 rotate-45 bg-status-input',
  plan: 'size-2 rotate-45 bg-status-plan',
  done: '',
  error: '',
};
/**
 * ticket 588: the shape name a forced-colors rule (styles.css) redraws in system colours, since fills and shadows are dropped there.
 * Check mark and cross are strokes (`currentColor`), they need none.
 */
export const GLYPH_SHAPE: Partial<Record<GlyphKind, 'dot' | 'ring' | 'diamond'>> = {
  idle: 'dot', working: 'ring', approval: 'diamond', input: 'diamond', plan: 'diamond',
};

/** ticket 230: a glyph alone says nothing, so the hover title says what it means (STATUS_HINTS) unless the caller gives its own. */
export function StatusGlyph({ kind, label, hollow = false, title }: { kind: GlyphKind; label: string; hollow?: boolean; title?: string }) {
  const inner = hollow
    ? <span data-glyph-shape="hollow" className="size-2 rounded-full border border-status-idle" />
    : kind === 'done' ? <Check aria-hidden strokeWidth={3} className="size-icon-status text-status-done" />
      : kind === 'error' ? <X aria-hidden strokeWidth={3} className="size-icon-status text-status-error" />
        : <span data-glyph-shape={GLYPH_SHAPE[kind]} className={shape[kind]} />;
  return (
    <span role="img" aria-label={label} title={title ?? STATUS_HINTS[kind]} data-glyph={hollow ? 'stopped' : kind} {...(hollow ? { 'data-stopped': true } : {})}
      className="inline-flex size-icon-status shrink-0 items-center justify-center">
      {inner}
    </span>
  );
}

/**
 * ticket 577: a diamond that says something waits must also say how many (ticket 410: one count per waiting chat). Tabs, the Projects
 * page and the project browser show the diamond with the number beside it; a count of 0 shows nothing, never a bare diamond.
 */
export function WaitingMark({ count, label }: { count: number; label?: string }) {
  if (count <= 0) return null;
  const text = label ?? NEEDS_YOU.count(count);
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <StatusGlyph kind="approval" label={text} />
      <Badge tone="warning">{count}</Badge>
    </span>
  );
}
