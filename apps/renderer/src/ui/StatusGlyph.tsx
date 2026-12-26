import { STATUS_HINTS, WORDS } from '#config';
import { STATE_MARK, STATUS_RULE, type StateId, type StatusId } from '@idx/tokens';
import { Check, Gauge, ShieldAlert, X } from 'lucide-react';
import { Loader } from './Loader';
import { cn } from '../lib/cn';
import { useRef } from 'react';
import { useAnchoredTooltip } from './Tooltip';
export type GlyphKind = 'working' | 'approval' | 'approval-safe' | 'approval-serious' | 'input' | 'plan' | 'done' | 'error' | 'idle' | 'running' | 'unread' | 'answer' | 'limit';

/**
 * ticket 382 visual language: status is told by SHAPE (and motion), colour only backs it up, so two glyphs never differ by hue alone.
 * ticket 1172 meaning map (docs/design/design-language.md section 0): four hues only. `attn` amber = waits on YOU, `danger` red = stop,
 * `ok` green = done. Working, idle, stopped and a new reply have no hue (ink).
 *   idle      small filled dot (ink, 3:1)         done   check mark (`ok`)
 *   working   the one loader (ui/Loader.tsx), turning, in ink; it breathes instead when motion is reduced (ticket 651)
 *   running   the same loader, still and breathing slowly (lists: ticket 630, no spinning in lists)
 *   approval  filled triangle (ticket 585: a request to allow) in `attn`   approval-safe  open triangle (low risk), `attn`
 *   approval-serious  filled octagon with a bar, in `danger` (High risk: stop and read)
 *   input / plan / answer  the SAME filled `attn` triangle: a chat that needs you wears ONE mark whatever it waits for (approval, question,
 *             plan). The reason is told by the word and the hover text (STATUS_HINTS), never by a second shape or hue.
 *   error     cross (`danger`)
 *   stopped   (`hollow`, ticket 232) an empty ring: the chat's process is not running
 * Every glyph sits in the same `icon-status` box so rows line up whatever the state.
 */
/** Hue of each glyph, taken from the status table. Waiting is amber, a failed result is red, done is ok, a stopped chat is ink. */
const KIND_STATUS: Record<GlyphKind, StatusId> = {
  working: 'running', running: 'running', approval: 'waiting', 'approval-safe': 'waiting', 'approval-serious': 'failed', input: 'waiting', plan: 'waiting', answer: 'waiting', limit: 'waiting', done: 'done', unread: 'stopped', error: 'failed', idle: 'stopped',
};
export const STATUS_GLYPH_TONE: Readonly<Record<GlyphKind, 'attn' | 'danger' | 'ok' | 'neutral'>> = {
  working: STATUS_RULE[KIND_STATUS.working].hue,
  running: STATUS_RULE[KIND_STATUS.running].hue,
  approval: STATUS_RULE[KIND_STATUS.approval].hue,
  'approval-safe': STATUS_RULE[KIND_STATUS['approval-safe']].hue,
  'approval-serious': STATUS_RULE[KIND_STATUS['approval-serious']].hue,
  input: STATUS_RULE[KIND_STATUS.input].hue,
  plan: STATUS_RULE[KIND_STATUS.plan].hue,
  answer: STATUS_RULE[KIND_STATUS.answer].hue,
  limit: STATUS_RULE[KIND_STATUS.limit].hue,
  done: STATUS_RULE[KIND_STATUS.done].hue,
  unread: STATUS_RULE[KIND_STATUS.unread].hue,
  error: STATUS_RULE[KIND_STATUS.error].hue,
  idle: STATUS_RULE[KIND_STATUS.idle].hue,
};
export const STATUS_GLYPH_VARIANTS = ['attn', 'danger', 'ok', 'neutral'] as const;
export const STATUS_GLYPH_SIZE_TOKENS = { sm: 'icon-status', md: 'icon' } as const;
const shape: Record<GlyphKind, string> = {
  idle: 'size-1.5 rounded-full bg-status-idle',
  working: '',
  approval: '',
  'approval-safe': '',
  'approval-serious': '',
  input: '',
  plan: '',
  done: '',
  error: '',
  // ticket 617 / ticket 630 list states: a still loader (no spin in lists; ticket 651: it breathes, a still open ring read as stuck), an ink unread dot (no hue). `answer` draws the Needs-you triangle (ticket 1172).
  running: '',
  unread: 'size-2 rounded-full bg-foreground-strong',
  answer: '',
  limit: '',
};
/**
 * ticket 588: the shape name a forced-colors rule (styles.css) redraws in system colours, since fills and shadows are dropped there.
 * Check mark and cross are strokes (`currentColor`), they need none.
 */
export const GLYPH_SHAPE: Partial<Record<GlyphKind, 'dot' | 'loader'>> = {
  idle: 'dot', working: 'loader', running: 'loader', unread: 'dot', // the approval kinds (and input / plan / answer, which draw the same triangle) are SVG (strokes/fills in currentColor), which forced colors keeps
};

/** ticket 585: the three approval shapes are SVG so they differ in outline, not just colour. */
const TRIANGLE = '12,2 22,21 2,21';
const OCTAGON = '8,2 16,2 22,8 22,16 16,22 8,22 2,16 2,8';
function ApprovalShape({ kind }: { kind: 'approval' | 'approval-safe' | 'approval-serious' }) {
  if (kind === 'approval-serious') {
    return (
      <svg aria-hidden viewBox="0 0 24 24" className="size-icon-status text-danger"><polygon points={OCTAGON} fill="currentColor" />
        <rect x="10.5" y="6" width="3" height="8" rx="1" className="fill-background" /><rect x="10.5" y="16" width="3" height="3" rx="1.5" className="fill-background" /></svg>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-icon-status text-attn">
      {kind === 'approval' ? <polygon points={TRIANGLE} fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /> : <polygon points={TRIANGLE} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />}
    </svg>
  );
}

/** ticket 230: a glyph alone says nothing, so the hover tooltip (ticket 1191: the kit tooltip) says what it means (STATUS_HINTS) unless the caller gives its own. */
export function StatusGlyph({ kind, label, hollow = false, title, quiet = false, mark = 'full', box = 'status' }: { kind: GlyphKind; label: string; hollow?: boolean; title?: string; /** ticket 942: a working mark whose work is not visibly going on stands still (Loader `quiet`). */ quiet?: boolean; /** A list row beside a rail that already names the wait: a dot, not a second alarm shape. The glyph kind stays for assistive tech. */ mark?: 'full' | 'dot'; /** `icon` is the 16 px sidebar stroke in `sidebar-foreground` (working and idle). `status` stays 12 px. */ box?: 'status' | 'icon' }) {
  const dot = mark === 'dot' && !hollow;
  const ref = useRef<HTMLSpanElement>(null);
  const tip = useAnchoredTooltip(title ?? STATUS_HINTS[kind], ref);
  const inner = hollow
    ? <span data-glyph-shape="hollow" className="size-2 rounded-full border border-status-idle" />
    : dot ? <span data-glyph-shape="dot" className={kind === 'error' ? 'size-1.5 rounded-full bg-danger' : 'size-1.5 rounded-full bg-attn'} />
    : kind === 'done' ? <Check aria-hidden strokeWidth={1.5} className="size-icon-status text-ok" />
      : kind === 'limit' ? <Gauge aria-hidden strokeWidth={1.5} className="size-icon-status text-attn" />
      : kind === 'error' ? <X aria-hidden strokeWidth={1.5} className="size-icon-status text-danger" />
        : kind === 'approval' || kind === 'approval-safe' || kind === 'approval-serious' ? <ApprovalShape kind={kind} />
          : kind === 'input' || kind === 'plan' || kind === 'answer' ? <ApprovalShape kind="approval" />
          : kind === 'working' || kind === 'running' ? <span data-glyph-shape="loader" className="inline-flex"><Loader still={kind === 'running'} quiet={quiet} strokeWidth={box === 'icon' ? 1.5 : undefined} className={box === 'icon' ? 'size-icon text-sidebar-foreground' : 'size-icon-status text-foreground/70'} /></span>
          : <span data-glyph-shape={GLYPH_SHAPE[kind]} className={shape[kind]} />;
  return (
    <span ref={ref} {...tip.handlers} aria-describedby={tip.describedBy} role="img" aria-label={label} data-kit="status-glyph" data-variant={STATUS_GLYPH_TONE[kind]} data-glyph={hollow ? 'stopped' : kind} {...(hollow ? { 'data-stopped': true } : {})} {...(dot ? { 'data-mark': 'dot' } : {})} {...(quiet && (kind === 'working' || kind === 'running') ? { 'data-quiet': true } : {})}
      className={cn('inline-flex shrink-0 items-center justify-center', box === 'icon' ? 'size-icon text-sidebar-foreground' : 'size-icon-status')}>
      {inner}
      {tip.node}
    </span>
  );
}

const role = (name: string): string => `var(--idx-${name})`;

/**
 * ticket 2027: the one state pill (the chat header, and anywhere a state is said in words): the mark's shape, its word and its colour, all from
 * `STATE_MARK` and `WORDS.state`. `iconOnly` keeps the shape alone for a narrow header; the word is then its name and hover text. Quiet = nothing.
 */
export function StatePill({ state, iconOnly = false, className }: { state: StateId; iconOnly?: boolean; className?: string | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  const word = state === 'quiet' ? undefined : WORDS.state[state];
  const tip = useAnchoredTooltip(iconOnly ? word : undefined, ref);
  if (state === 'quiet' || !word) return null;
  const { icon, ink, pill } = STATE_MARK[state];
  return (
    <span ref={ref} {...tip.handlers} aria-describedby={tip.describedBy} data-state-pill={state} {...(iconOnly ? { role: 'img', 'aria-label': word } : {})}
      className={cn('inline-flex h-state-pill shrink-0 select-none items-center gap-1.5 whitespace-nowrap rounded-full border type-caption font-semibold', iconOnly ? 'px-1.5' : 'px-2', className)}
      style={{ color: role(ink), borderColor: role(pill.border), ...(pill.fill ? { background: role(pill.fill) } : {}) }}>
      {icon === 'triangle' ? <ApprovalShape kind="approval" />
        : icon === 'x' ? <X aria-hidden strokeWidth={2} className="size-icon-status" />
          : icon === 'shield-alert' ? <ShieldAlert aria-hidden strokeWidth={1.75} className="size-icon-status" />
            : icon === 'loader' ? <Loader className="size-icon-status text-current" />
              : <span aria-hidden className="size-2 rounded-full bg-current" />}
      {iconOnly ? null : <span data-state-word>{word}</span>}
      {tip.node}
    </span>
  );
}

/** The thin bar over a chat's header, in the pill's colour. The header it sits in is `relative`. */
export function StateBar({ state, className }: { state: StateId; className?: string | undefined }) {
  if (state === 'quiet') return null;
  const mark = STATE_MARK[state];
  return <span aria-hidden data-state-bar={state} className={cn('pointer-events-none absolute inset-x-0 top-0 h-state-bar', className)} style={{ background: role(('bar' in mark ? mark.bar : mark.rail) ?? mark.pill.border) }} />;
}
