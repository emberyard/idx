import { NEEDS_YOU, STATUS_HINTS } from '#config';
import { Badge } from './Badge';
import { Check, X } from 'lucide-react';
import { Loader } from './Loader';
export type GlyphKind = 'working' | 'approval' | 'approval-safe' | 'approval-serious' | 'input' | 'plan' | 'done' | 'error' | 'idle' | 'running' | 'unread' | 'answer' | 'limit';

/**
 * ticket 382 visual language: status is told by SHAPE (and motion), colour only backs it up, so two glyphs never differ by hue alone.
 *   idle      small filled dot (neutral)          done   check mark
 *   working   the one loader (ui/Loader.tsx), turning; it breathes instead when motion is reduced (ticket 651)
 *   running   the same loader, still and breathing slowly (lists: ticket 630, no spinning in lists)
 *   approval  filled triangle (ticket 585: a request to allow; CAUTION)   approval-safe  open triangle (low risk)
 *   approval-serious  filled octagon with a bar, in the danger colour (never a normal item)
 *   input     filled rounded square (a question for you)   plan  filled diamond (a plan to approve)
 *   error     cross
 *   stopped   (`hollow`, ticket 232) an empty ring: the chat's process is not running
 * Every glyph sits in the same `icon-status` box so rows line up whatever the state.
 */
const shape: Record<GlyphKind, string> = {
  idle: 'size-1.5 rounded-full bg-status-idle',
  working: '',
  approval: '',
  'approval-safe': '',
  'approval-serious': '',
  input: 'size-2 rounded-xs bg-status-input',
  plan: 'size-2 rotate-45 bg-status-plan',
  done: '',
  error: '',
  // ticket 617 / ticket 630 list states: a still loader (no spin in lists; ticket 651: it breathes, a still open ring read as stuck), an ink unread dot (no hue), the question square in the Needs-you amber.
  running: '',
  unread: 'size-2 rounded-full bg-foreground-strong',
  answer: 'size-2 rounded-xs bg-status-approval',
  limit: 'size-2 rounded-full bg-status-approval',
};
/**
 * ticket 588: the shape name a forced-colors rule (styles.css) redraws in system colours, since fills and shadows are dropped there.
 * Check mark and cross are strokes (`currentColor`), they need none.
 */
export const GLYPH_SHAPE: Partial<Record<GlyphKind, 'dot' | 'loader' | 'diamond' | 'square'>> = {
  idle: 'dot', working: 'loader', input: 'square', plan: 'diamond', running: 'loader', unread: 'dot', answer: 'square', limit: 'dot', // the approval kinds are SVG (strokes/fills in currentColor), which forced colors keeps
};

/** ticket 585: the three approval shapes are SVG so they differ in outline, not just colour. */
const TRIANGLE = '12,2 22,21 2,21';
const OCTAGON = '8,2 16,2 22,8 22,16 16,22 8,22 2,16 2,8';
function ApprovalShape({ kind }: { kind: 'approval' | 'approval-safe' | 'approval-serious' }) {
  if (kind === 'approval-serious') {
    return (
      <svg aria-hidden viewBox="0 0 24 24" className="size-icon-status text-status-error"><polygon points={OCTAGON} fill="currentColor" />
        <rect x="10.5" y="6" width="3" height="8" rx="1" className="fill-background" /><rect x="10.5" y="16" width="3" height="3" rx="1.5" className="fill-background" /></svg>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-icon-status text-status-approval">
      {kind === 'approval' ? <polygon points={TRIANGLE} fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /> : <polygon points={TRIANGLE} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />}
    </svg>
  );
}

/** ticket 230: a glyph alone says nothing, so the hover title says what it means (STATUS_HINTS) unless the caller gives its own. */
export function StatusGlyph({ kind, label, hollow = false, title, quiet = false, mark = 'full' }: { kind: GlyphKind; label: string; hollow?: boolean; title?: string; /** ticket 942: a working mark whose work is not visibly going on stands still (Loader `quiet`). */ quiet?: boolean; /** A list row beside a rail that already names the wait: a dot, not a second alarm shape. The glyph kind stays for assistive tech. */ mark?: 'full' | 'dot' }) {
  const dot = mark === 'dot' && !hollow;
  const inner = hollow
    ? <span data-glyph-shape="hollow" className="size-2 rounded-full border border-status-idle" />
    : dot ? <span data-glyph-shape="dot" className={kind === 'error' ? 'size-1.5 rounded-full bg-status-error' : 'size-1.5 rounded-full bg-status-approval'} />
    : kind === 'done' ? <Check aria-hidden strokeWidth={3} className="size-icon-status text-status-done" />
      : kind === 'error' ? <X aria-hidden strokeWidth={3} className="size-icon-status text-status-error" />
        : kind === 'approval' || kind === 'approval-safe' || kind === 'approval-serious' ? <ApprovalShape kind={kind} />
          : kind === 'working' || kind === 'running' ? <span data-glyph-shape="loader" className="inline-flex"><Loader still={kind === 'running'} quiet={quiet} className={kind === 'running' ? 'text-status-working' : undefined} /></span>
          : <span data-glyph-shape={GLYPH_SHAPE[kind]} className={shape[kind]} />;
  return (
    <span role="img" aria-label={label} title={title ?? STATUS_HINTS[kind]} data-glyph={hollow ? 'stopped' : kind} {...(hollow ? { 'data-stopped': true } : {})} {...(dot ? { 'data-mark': 'dot' } : {})} {...(quiet && (kind === 'working' || kind === 'running') ? { 'data-quiet': true } : {})}
      className="inline-flex size-icon-status shrink-0 items-center justify-center">
      {inner}
    </span>
  );
}

/**
 * ticket 577: a diamond that says something waits must also say how many (ticket 410: one count per waiting chat). Tabs, the Projects
 * page and the project browser show the diamond with the number beside it; a count of 0 shows nothing, never a bare diamond.
 */
export function WaitingMark({ count, label, glyph = 'approval', quiet = false }: { count: number; label?: string; /** ticket 591: the shape of the most serious waiting request (chat/risk glyphOfRisk); plain approval when none has a verdict. */ glyph?: GlyphKind;
  /** ticket 636 (audit ATT-01/04): a number only, neutral, no amber: the project tabs (the Needs you list and the chat's row are the loud places). */ quiet?: boolean }) {
  if (count <= 0) return null;
  const text = label ?? NEEDS_YOU.count(count);
  if (quiet) {
    return (
      <span role="img" aria-label={text} title={text} data-glyph="needs-you-count" data-needs-you-count={count} className="inline-flex shrink-0 items-center">
        <Badge tone="neutral">{count}</Badge>
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <StatusGlyph kind={glyph} label={text} />
      <Badge tone="warning">{count}</Badge>
    </span>
  );
}
