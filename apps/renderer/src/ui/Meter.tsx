import { ACCOUNTS } from '#config';
import { cn } from '../lib/cn';
import type { ReactNode } from 'react';
import { Tooltip } from './Tooltip';

/**
 * ticket 1164 (wave 3 kit): the one meter, for usage, context and progress. `bar` is 4 high, `ring` is a 16 px ring (the context ring), `segmented` is one bar per plan
 * window. The fill is ink (a meter that is fine has no hue); `near` (from `ACCOUNTS.usage.warnAtPercent`, 80) is amber, `reached` is red only when the caller
 * passes that tone (a rejected window verdict, never a rounded or clamped percent), and a value the CLI did not report is
 * `unknown`: an empty track and the words you pass in `valueText`, never 0%. `role="meter"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` and
 * `aria-valuetext` ("91% used, resets 14:00"). The fill never animates (1b.1: a number that eases looks like a different number).
 */
export const METER_VARIANTS = ['bar', 'ring', 'segmented'] as const;
export type MeterVariant = (typeof METER_VARIANTS)[number];
/** Meter size per variant: a bar is one spacing step (4) high; a ring is the icon size (16). */
export const METER_SIZE_TOKENS = { bar: 1, ring: 'icon' } as const;
export type MeterState = 'ok' | 'near' | 'reached' | 'unknown';
/**
 * The state of a percentage: `null` = not reported. A percent never means `reached`: 99.6 rounds to 100 and the window still sends.
 * The caller passes `tone="reached"` for a rejected window verdict.
 */
export function meterState(percent: number | null): MeterState {
  if (percent === null || Number.isNaN(percent)) return 'unknown';
  return percent >= ACCOUNTS.usage.warnAtPercent ? 'near' : 'ok';
}
const fill: Record<MeterState | 'neutral', string> = { ok: 'bg-foreground', near: 'bg-attn', reached: 'bg-danger', unknown: 'bg-transparent', neutral: 'bg-foreground' };
const stroke: Record<MeterState | 'neutral', string> = { ok: 'text-foreground', near: 'text-attn', reached: 'text-danger', unknown: 'text-transparent', neutral: 'text-foreground' };
const clamp = (n: number): number => Math.min(100, Math.max(0, n));
/** The risk is a word as well as a hue, so a near or reached meter is not told by colour alone. */
const W = ACCOUNTS.usage.meterWords;
function spokenValue(base: string, state: MeterState | 'neutral'): string | undefined {
  if (state === 'near' && !W.alreadySays.near.test(base)) return base ? `${base}, ${W.spoken.near}` : W.spoken.near;
  if (state === 'reached' && !W.alreadySays.reached.test(base)) return base ? `${base}, ${W.spoken.reached}` : W.spoken.reached;
  if (state === 'unknown' && base === '') return W.spoken.notReported;
  return base === '' ? undefined : base;
}

export interface MeterProps {
  variant?: Exclude<MeterVariant, 'segmented'>;
  /** Percent used, 0 to 100; `null` = not reported. */
  value: number | null;
  /** What the meter measures ("Weekly"). */
  label: string;
  /** Spoken value ("91% used, resets 14:00"; for `unknown`, the words that say it was not reported). */
  valueText?: string;
  className?: string;
  /** ticket 1164 (K3): a `data-testid` on the meter element (pages and live checks address their meters by it). */
  testId?: string;
  /** `auto` paints ink or amber from the value (a percent of 100 stays near). `neutral` stays ink at every value (a checklist, not a limit). `reached` is the caller's verdict (a rejected window): the word and the red fill. */
  tone?: 'auto' | 'neutral' | MeterState;
  /** ticket 1259: a bar's thickness. `sm` 4 px (rows, footers); `md` 8 px, the one figure of a popover or a page. */
  size?: 'sm' | 'md';
}
/** ticket 1164 (K6, K7): contract props (`KIT.Meter.props`), typed against `MeterProps`. */
export const METER_PROPS = ['testId', 'tone', 'size'] as const satisfies readonly (keyof MeterProps)[];
export function Meter({ variant = 'bar', value, label, valueText, className, testId, tone = 'auto', size = 'sm' }: MeterProps) {
  const state = tone === 'neutral' && value !== null && !Number.isNaN(value) ? 'neutral' : tone === 'ok' || tone === 'near' || tone === 'reached' || tone === 'unknown' ? tone : meterState(value);
  const v = value === null ? null : clamp(value);
  const baseText = valueText ?? (v === null ? '' : `${Math.round(v)}%`);
  const aria = { role: 'meter' as const, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': v ?? undefined, 'aria-valuetext': spokenValue(baseText, state) };
  const word = state === 'near' || state === 'reached' ? W.mark[state] : undefined;
  const mark = word ? <span aria-hidden data-meter-state className={cn('shrink-0 type-caption', state === 'reached' ? 'text-danger-text' : 'text-attn-text')}>{word}</span> : null;
  if (variant === 'ring') {
    const ring = (
      <svg {...aria} viewBox="0 0 16 16" fill="none" data-kit="meter" data-variant="ring" data-state={state} data-testid={testId} className={cn('size-icon shrink-0 -rotate-90', className)}>
        <circle cx="8" cy="8" r="6" pathLength={100} stroke="currentColor" strokeWidth="2" className="text-overlay-hover" />
        {v === null ? null : <circle cx="8" cy="8" r="6" pathLength={100} stroke="currentColor" strokeWidth="2" strokeLinecap="butt" strokeDasharray={`${v} 100`} className={stroke[state]} />}
      </svg>
    );
    return mark ? <span className="inline-flex items-center gap-1">{ring}{mark}</span> : ring;
  }
  return (
    <div {...aria} data-kit="meter" data-variant="bar" data-state={state} data-testid={testId} data-size={size} className={cn('flex w-full min-w-0 items-center gap-1.5', className)}>
      <div data-meter-track className={cn(size === 'md' ? 'h-2' : 'h-1', 'min-w-0 flex-1 overflow-hidden rounded-full bg-overlay-hover')}>
        <div data-meter-fill className={cn('h-full rounded-full', fill[state])} style={{ width: `${v ?? 0}%` }} />
      </div>
      {mark}
    </div>
  );
}

export interface MeterSegment { id: string; label: string; value: number | null; valueText?: string }
/** One bar per plan window (Session, Weekly), side by side with a gap; each is its own `meter`. */
export function SegmentedMeter({ segments, label, className }: { segments: readonly MeterSegment[]; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} data-kit="meter" data-variant="segmented" className={cn('flex w-full items-center gap-1', className)}>
      {segments.map((s) => <Meter key={s.id} value={s.value} label={s.label} {...(s.valueText ? { valueText: s.valueText } : {})} />)}
    </div>
  );
}

// ---------------------------------------------------------------- Plan-limit bars (one rule)

/**
 * THE plan-limit bar of the desktop app (`LIMIT_VIEW.bar`, `limitBar` in @idx/protocol/limit-view): a fuel gauge whose fill is what is
 * LEFT, so it agrees with "N% left". OK = ink, Low = amber, Reached = an empty track with a red outline and a red start mark (never an
 * empty bar that reads as "no data"), Not reported = no bar. Every limit bar and every limit colour in the app comes from here; a file
 * that draws its own limit bar or picks its own limit colour fails `usage/limitSites.test.ts`.
 */
export interface LimitBarLike { state: 'ok' | 'near' | 'reached' | 'unknown'; left: number | undefined; figure: string; word: string | undefined; pace: { left: number; label: string } | undefined }
const LIMIT_FILL: Record<LimitBarLike['state'], string> = { ok: 'bg-foreground/70', near: 'bg-attn', reached: 'bg-danger', unknown: 'bg-transparent' };
const LIMIT_STROKE: Record<LimitBarLike['state'], string> = { ok: 'text-foreground/70', near: 'text-attn', reached: 'text-danger', unknown: 'text-transparent' };
const LIMIT_TEXT: Record<LimitBarLike['state'], string> = { ok: 'text-foreground', near: 'text-attn-text', reached: 'text-danger-text', unknown: 'text-muted-foreground' };
/** The colour of a limit's figure and state word (the only place a limit picks a colour). */
export function limitTextTone(state: LimitBarLike['state']): string { return LIMIT_TEXT[state]; }
/** The fill colour of a small limit mark (a dot) in the same state colours. OK has no mark. */
export function limitDotTone(state: LimitBarLike['state']): string | undefined { return state === 'near' || state === 'reached' ? LIMIT_FILL[state] : undefined; }

type DataAttrs = Readonly<Record<`data-${string}`, string | number | boolean | undefined>>;
export function LimitMeter({ bar, label, size = 'sm', variant = 'bar', showPace = false, testId, paceTestId, className, attrs }: {
  bar: LimitBarLike; label: string; size?: 'sm' | 'md'; attrs?: DataAttrs | undefined;
  /** `ring`: the icon-size ring of a one-line readout; same rule (the arc is what is left). */
  variant?: 'bar' | 'ring';
  /** The even-pace mark, only where there is room for it and its hover words (Activity). */
  showPace?: boolean; testId?: string | undefined; paceTestId?: string | undefined; className?: string | undefined;
}) {
  if (bar.left === undefined || bar.state === 'unknown') return null;
  const spoken = bar.word ? `${bar.figure}, ${bar.word}` : bar.figure;
  const aria = { role: 'meter' as const, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': bar.left, 'aria-valuetext': spoken };
  if (variant === 'ring') {
    return (
      <svg {...aria} data-testid={testId} {...attrs} viewBox="0 0 16 16" fill="none" data-kit="meter" data-variant="limit-ring" data-state={bar.state} data-left={bar.left} className={cn('size-icon shrink-0 -rotate-90', className)}>
        <circle cx="8" cy="8" r="6" pathLength={100} stroke="currentColor" strokeWidth="2" className={bar.state === 'reached' ? 'text-danger' : 'text-overlay-hover'} />
        {bar.left > 0 ? <circle cx="8" cy="8" r="6" pathLength={100} stroke="currentColor" strokeWidth="2" strokeLinecap="butt" strokeDasharray={`${clamp(bar.left)} 100`} className={LIMIT_STROKE[bar.state]} /> : null}
      </svg>
    );
  }
  return (
    // Full width by default (a row's bar); a caller in a row of other parts gives its own width (`w-9`, `flex-1`).
    <span className={cn('relative flex min-w-0 shrink-0 items-center', size === 'md' ? 'h-2' : 'h-1', className ?? 'w-full')}>
      <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={bar.left} aria-valuetext={spoken}
        data-testid={testId} {...attrs} data-kit="meter" data-variant="limit" data-state={bar.state} data-left={bar.left}
        className={cn('relative block h-full w-full overflow-hidden rounded-full bg-overlay-hover', bar.state === 'reached' && 'ring-1 ring-inset ring-danger')}>
        <span data-meter-fill data-limit-fill className={cn('block h-full rounded-full', LIMIT_FILL[bar.state])} style={{ width: `${clamp(bar.left)}%` }} />
        {bar.state === 'reached' ? <span aria-hidden data-limit-end className="absolute inset-y-0 left-0 w-1 rounded-l-full bg-danger" /> : null}
      </span>
      {showPace && bar.pace ? (
        <Tooltip bare label={bar.pace.label}>
          <span aria-hidden data-testid={paceTestId} data-pace={bar.pace.left} className="absolute -inset-y-1 w-px bg-foreground" style={{ left: `${clamp(bar.pace.left)}%` }} />
        </Tooltip>
      ) : null}
    </span>
  );
}

/**
 * The one row of a plan window everywhere it is listed: name and figure on a line, the bar, then [state word ·] the reset. A Reached row's
 * figure is the state word; a Low row's word is "Running low"; never two state words. Not reported: the words, no bar.
 */
export function LimitRow({ name, label: labelProp, bar, meta, hover, size = 'sm', showPace = false, className, attrs = {} }: {
  name: ReactNode; /** The meter's accessible name ("This week usage"); defaults to the name when it is text. */ label?: string | undefined; bar: LimitBarLike; meta?: string | undefined; hover?: string | undefined; size?: 'sm' | 'md'; showPace?: boolean; className?: string | undefined;
  /** Test and harness hooks per part (`data-*` only). */
  attrs?: { row?: DataAttrs; figure?: DataAttrs; meter?: DataAttrs; meta?: DataAttrs; pace?: string };
}) {
  const figure = <span {...attrs.figure} data-limit-figure data-state={bar.state} className={cn('shrink-0 tabular-nums font-medium', limitTextTone(bar.state))}>{bar.figure}</span>;
  const label = labelProp ?? (typeof name === 'string' ? name : bar.figure);
  return (
    <div {...attrs.row} data-limit-row data-state={bar.state} className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
        {hover ? <Tooltip label={hover}>{figure}</Tooltip> : figure}
      </span>
      <LimitMeter bar={bar} label={label} size={size} showPace={showPace} attrs={attrs.meter} paceTestId={attrs.pace} />
      {bar.word || meta ? (
        <span {...attrs.meta} data-limit-meta className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
          {bar.word ? <span data-limit-word className={cn('font-medium', limitTextTone(bar.state))}>{bar.word}</span> : null}
          {bar.word && meta ? ' · ' : null}
          {meta}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The context meter's colours (it FILLS UP: fill = used): ink, amber when close to full, red when almost full (`CONTEXT_METER`,
 * `contextLevel`). Every context bar and context word picks its colour here.
 */
const CONTEXT_FILL = { ok: 'bg-foreground/70', near: 'bg-attn', full: 'bg-danger', unknown: 'bg-transparent' } as const;
const CONTEXT_TEXT = { ok: 'text-foreground', near: 'text-attn-text', full: 'text-danger-text', unknown: 'text-muted-foreground' } as const;
export type ContextLevelName = keyof typeof CONTEXT_FILL;
export function contextFillTone(level: ContextLevelName): string { return CONTEXT_FILL[level]; }
export function contextTextTone(level: ContextLevelName): string { return CONTEXT_TEXT[level]; }
