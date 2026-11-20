import { ACCOUNTS } from '#config';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): the one meter, for usage, context and progress. `bar` is 4 high, `ring` is a 16 px ring (the context ring), `segmented` is one bar per plan
 * window. The fill is ink (a meter that is fine has no hue); `near` (from `ACCOUNTS.usage.warnAtPercent`, 80) is amber, `reached` (100) is red, and a value the CLI did not report is
 * `unknown`: an empty track and the words you pass in `valueText`, never 0%. `role="meter"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` and
 * `aria-valuetext` ("91% used, resets 14:00"). The fill never animates (1b.1: a number that eases looks like a different number).
 */
export const METER_VARIANTS = ['bar', 'ring', 'segmented'] as const;
export type MeterVariant = (typeof METER_VARIANTS)[number];
/** Meter size per variant: a bar is one spacing step (4) high; a ring is the icon size (16). */
export const METER_SIZE_TOKENS = { bar: 1, ring: 'icon' } as const;
export type MeterState = 'ok' | 'near' | 'reached' | 'unknown';
/** The state of a percentage: `null` = not reported. */
export function meterState(percent: number | null): MeterState {
  if (percent === null || Number.isNaN(percent)) return 'unknown';
  if (percent >= 100) return 'reached';
  return percent >= ACCOUNTS.usage.warnAtPercent ? 'near' : 'ok';
}
const fill: Record<MeterState | 'neutral', string> = { ok: 'bg-foreground', near: 'bg-attn', reached: 'bg-danger', unknown: 'bg-transparent', neutral: 'bg-foreground' };
const stroke: Record<MeterState | 'neutral', string> = { ok: 'text-foreground', near: 'text-attn', reached: 'text-danger', unknown: 'text-transparent', neutral: 'text-foreground' };
const clamp = (n: number): number => Math.min(100, Math.max(0, n));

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
  /** `auto` paints ink, amber or red from the value. `neutral` stays ink at every value (a checklist, not a limit). */
  tone?: 'auto' | 'neutral';
  /** ticket 1259: a bar's thickness. `sm` 4 px (rows, footers); `md` 8 px, the one figure of a popover or a page. */
  size?: 'sm' | 'md';
}
/** ticket 1164 (K6, K7): contract props (`KIT.Meter.props`), typed against `MeterProps`. */
export const METER_PROPS = ['testId', 'tone', 'size'] as const satisfies readonly (keyof MeterProps)[];
export function Meter({ variant = 'bar', value, label, valueText, className, testId, tone = 'auto', size = 'sm' }: MeterProps) {
  const state = tone === 'neutral' && value !== null && !Number.isNaN(value) ? 'neutral' : meterState(value);
  const v = value === null ? null : clamp(value);
  const aria = { role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': v ?? undefined, 'aria-valuetext': valueText ?? (v === null ? undefined : `${Math.round(v)}%`) } as const;
  if (variant === 'ring') {
    return (
      <svg {...aria} viewBox="0 0 16 16" fill="none" data-kit="meter" data-variant="ring" data-state={state} data-testid={testId} className={cn('size-icon shrink-0 -rotate-90', className)}>
        <circle cx="8" cy="8" r="6" pathLength={100} stroke="currentColor" strokeWidth="2" className="text-overlay-hover" />
        {v === null ? null : <circle cx="8" cy="8" r="6" pathLength={100} stroke="currentColor" strokeWidth="2" strokeLinecap="butt" strokeDasharray={`${v} 100`} className={stroke[state]} />}
      </svg>
    );
  }
  return (
    <div {...aria} data-kit="meter" data-variant="bar" data-state={state} data-testid={testId} data-size={size} className={cn(size === 'md' ? 'h-2' : 'h-1', 'w-full overflow-hidden rounded-full bg-overlay-hover', className)}>
      <div className={cn('h-full rounded-full', fill[state])} style={{ width: `${v ?? 0}%` }} />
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
