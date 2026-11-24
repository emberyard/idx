import { ACCOUNTS } from '#config';
import { cn } from '../lib/cn';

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
