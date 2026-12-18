import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { useState } from 'react';
import { DateRange, Segmented } from '../ui';
import { dayString, effectiveRange, periodOf, type ActivityFilters } from '../usage/activityModel';
import { periodWords, presetDays, presetFor, sinceWords } from './rangeModel';

const R = ACTIVITY_TABS.range;

/**
 * ticket 1602: the one range control. Presets as one switch, the chosen range as words that are never cut, and Custom: ONE calendar for a range
 * (two months side by side, click a start then an end, typed days, the presets again, Apply / Cancel, Esc closes). All time says where it starts.
 */
export function RangeControl({ filters, set, now }: { filters: ActivityFilters; set: (p: Partial<ActivityFilters>) => void; now: number }) {
  const [open, setOpen] = useState(false);
  const range = effectiveRange(filters);
  const words = periodWords(filters, now);
  // The calendar opens on the days now showing, whichever preset made them.
  const { sinceMs, untilMs } = periodOf(filters, now);
  const shownFrom = dayString(sinceMs);
  const shownTo = dayString((untilMs ?? now + 1) - 1);
  const choose = (id: string): void => {
    if (id === 'custom') { setOpen(true); set({ range: 'custom', offset: 0 }); return; }
    set({ range: id as ActivityFilters['range'], offset: 0 });
  };
  return (
    <div data-testid="activity-range" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <Segmented size="xs" label={R.label} value={range} onValueChange={choose} options={R.presets.map((p) => ({ value: p.id, label: p.label }))} />
      <DateRange label={R.label} from={shownFrom} to={shownTo} maxDay={dayString(now)} open={open} onOpenChange={setOpen}
        triggerLabel={words} testId="activity-period" onChange={(from, to) => {
          const id = presetFor(from, to, now, filters.first, filters.ledgerFirst);
          set(id === 'custom' ? { range: 'custom', from, to, offset: 0 } : { range: id as ActivityFilters['range'], from, to, offset: 0 });
        }}
        apply={{ applyLabel: R.apply, cancelLabel: R.cancel, presets: R.presets.filter((p) => p.id !== 'custom' && presetDays(p.id, now, filters.first, filters.ledgerFirst) !== null).map((p) => ({ id: p.id, label: p.label, range: () => presetDays(p.id, now, filters.first, filters.ledgerFirst)! })) }} />
      {range === 'all' ? <span data-testid="activity-since" className="type-meta text-muted-foreground">{sinceWords(filters.first)}</span> : null}
      {range === 'lifetime' ? <span data-testid="activity-since" className="type-meta text-muted-foreground">{filters.ledgerFirst === '' ? R.lifetimeNone : sinceWords(filters.ledgerFirst)}</span> : null}
    </div>
  );
}
