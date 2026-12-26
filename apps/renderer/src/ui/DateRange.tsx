import { COMPACT_TIME, USAGE_ACTIVITY } from '#config';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Button } from './Button';
import { Input } from './Input';
import { Popover } from './Popover';

/** One range calendar: two months, click a start then an end, arrows move the day, typed dates are accepted. */
export const DATE_RANGE_VARIANTS = ['range'] as const;

const pad = (n: number): string => String(n).padStart(2, '0');
export const toDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = (s: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > COMPACT_TIME.months.length || day < 1) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
};
const MONTHS = COMPACT_TIME.months;
const WEEKDAYS = COMPACT_TIME.weekdays;

/** "31 Oct 2026", "31 Oct", or YYYY-MM-DD. A missing year is the year of `around`. */
export function parseTypedDay(text: string, around: Date): Date | null {
  const iso = parseIso(text);
  if (iso) return iso;
  const m = /^(\d{1,2})\s+([A-Za-z]{3,})(?:\s+(\d{4}))?$/.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.findIndex((name) => name.toLowerCase() === m[2]!.slice(0, 3).toLowerCase());
  if (month < 0) return null;
  const year = m[3] ? Number(m[3]) : around.getFullYear();
  const d = new Date(year, month, Number(m[1]));
  return d.getMonth() === month ? d : null;
}

/** "5 Nov 2026", the same day-month-year order as the rest of the app. */
export function formatTypedDay(iso: string): string {
  const d = parseIso(iso);
  if (!d) return iso;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const startOfMonth = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), 1);
const addMonths = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth() + n, 1);

function daysOf(month: Date): Array<Date | null> {
  const first = startOfMonth(month);
  const lead = first.getDay();
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: Array<Date | null> = Array.from({ length: lead }, () => null);
  for (let i = 1; i <= count; i++) cells.push(new Date(first.getFullYear(), first.getMonth(), i));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export interface DateRangeProps {
  label: string;
  from: string;
  to: string;
  /** Latest day that may be chosen (YYYY-MM-DD). */
  maxDay?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChange: (from: string, to: string) => void;
  /** The quiet label on the trigger ("31 Oct – 7 Nov"). */
  triggerLabel: string;
  testId?: string;
  /**
   * ticket 1602: a choice is held as a draft until Apply (Cancel and Esc drop it); the preset buttons are the caller's own (each gives the two days
   * it stands for) and apply at once. Without it the range applies as soon as the second day is clicked, as before.
   */
  apply?: { applyLabel: string; cancelLabel: string; presets: ReadonlyArray<{ id: string; label: string; range(): readonly [string, string] }> };
}

/** One range control. The trigger is a quiet label; the panel is two months, presets, and two typed dates. */
export function DateRange({ label, from, to, maxDay, open: openProp, onOpenChange, onChange, triggerLabel, testId, apply }: DateRangeProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = openProp ?? uncontrolled;
  const setOpen = (v: boolean): void => { onOpenChange?.(v); if (openProp === undefined) setUncontrolled(v); };
  const max = maxDay ? parseIso(maxDay) : null;
  const initial = parseIso(from) ?? new Date();
  const [cursor, setCursor] = useState(() => {
    const end = parseIso(to);
    return end ? addMonths(startOfMonth(end), -1) : startOfMonth(initial);
  });
  const [anchorDay, setAnchorDay] = useState<string | null>(null);
  // Apply mode: the range being chosen. Held here until Apply; the calendar and the two typed days both edit it.
  const [draft, setDraft] = useState<readonly [string, string]>([from, to]);
  const [focusDay, setFocusDay] = useState(from || toDay(new Date()));
  const [typedFrom, setTypedFrom] = useState(() => formatTypedDay(from));
  const [typedTo, setTypedTo] = useState(() => formatTypedDay(to));
  const gridRef = useRef<HTMLDivElement>(null);
  const focusGrid = useRef(false);
  const wasOpen = useRef(false);
  const months = useMemo(() => [cursor, addMonths(cursor, 1)], [cursor]);
  useEffect(() => {
    if (open && !wasOpen.current) {
      const end = parseIso(to);
      if (end) setCursor(addMonths(startOfMonth(end), -1));
      setTypedFrom(formatTypedDay(from));
      setTypedTo(formatTypedDay(to));
      setFocusDay(from || toDay(new Date()));
      setDraft([from, to]);
      setAnchorDay(null);
    }
    wasOpen.current = open;
  }, [open, from, to]);
  useEffect(() => {
    if (!focusGrid.current) return;
    focusGrid.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [focusDay, cursor]);

  const commit = (a: string, b: string): void => {
    const left = a <= b ? a : b;
    const right = a <= b ? b : a;
    if (maxDay && right > maxDay) return;
    onChange(left, right);
    setTypedFrom(formatTypedDay(left));
    setTypedTo(formatTypedDay(right));
    setAnchorDay(null);
    setOpen(false);
  };
  /** Apply mode: show a chosen range in the calendar and in the two boxes without applying it. */
  const hold = (a: string, b: string): void => {
    const left = a <= b ? a : b;
    const right = a <= b ? b : a;
    setDraft([left, right]);
    setTypedFrom(formatTypedDay(left));
    setTypedTo(formatTypedDay(right));
    setAnchorDay(null);
  };
  const pick = (day: string): void => {
    if (maxDay && day > maxDay) return;
    if (!anchorDay) { setAnchorDay(day); setFocusDay(day); if (apply) { setDraft([day, day]); setTypedFrom(formatTypedDay(day)); setTypedTo(formatTypedDay(day)); } return; }
    if (apply) { hold(anchorDay, day); return; }
    commit(anchorDay, day);
  };
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? 7 : e.key === 'ArrowUp' ? -7 : 0;
    if (!d && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const cur = parseIso(focusDay) ?? new Date();
    if (d) {
      const next = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + d);
      if (max && next > max) return;
      const iso = toDay(next);
      setFocusDay(iso);
      const nextMonth = startOfMonth(next);
      const left = startOfMonth(cursor);
      const right = addMonths(left, 1);
      if (nextMonth.getTime() < left.getTime()) setCursor(nextMonth);
      else if (nextMonth.getTime() > right.getTime()) setCursor(addMonths(nextMonth, -1));
      if (e.currentTarget.contains(document.activeElement)) focusGrid.current = true;
      return;
    }
    pick(focusDay);
  };
  const applyTyped = (): void => {
    const a = parseTypedDay(typedFrom, initial);
    const b = parseTypedDay(typedTo, initial);
    if (!a || !b) return;
    if (apply) { const [x, y] = toDay(a) <= toDay(b) ? [toDay(a), toDay(b)] : [toDay(b), toDay(a)]; if (maxDay && y > maxDay) return; hold(x, y); return; }
    commit(toDay(a), toDay(b));
  };
  /** Apply mode: Apply takes what is typed (when it is two real days) or else the range held in the calendar. */
  const confirm = (): void => {
    const a = parseTypedDay(typedFrom, initial);
    const b = parseTypedDay(typedTo, initial);
    if (a && b) { commit(toDay(a), toDay(b)); return; }
    if (typedFrom.trim() === '' && typedTo.trim() === '') commit(draft[0], draft[1]);
  };
  const preset = (days: number): void => {
    const end = max ?? new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1));
    commit(toDay(start), toDay(end));
  };

  return (
    <>
      <button ref={anchor} type="button" data-kit="date-range" data-variant="range" aria-haspopup="dialog" aria-expanded={open} aria-label={label}
        onClick={() => setOpen(!open)}
        data-testid={testId}
        className="-mr-2 min-h-control-sm whitespace-nowrap rounded-md px-2 type-meta tabular-nums text-subtle-foreground state-fill hover:text-foreground focus-ring">
        {triggerLabel}
      </button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} label={label} className="p-4">
        <div className="flex flex-col gap-3">
          <div className="flex h-7 items-center gap-2">
            <p className="type-ui font-medium text-foreground">{label}</p>
            <span className="flex-1" />
            <Button size="sm" variant="quiet" aria-label="Previous months" onClick={() => setCursor(addMonths(cursor, -1))}>‹</Button>
            <Button size="sm" variant="quiet" aria-label="Next months" onClick={() => setCursor(addMonths(cursor, 1))}>›</Button>
          </div>
          <div className="flex items-center gap-1">
            {apply
              ? apply.presets.map((r) => <Button key={r.id} size="sm" variant="ghost" data-testid={`range-popover-${r.id}`} onClick={() => { const [x, y] = r.range(); commit(x, y); }}>{r.label}</Button>)
              : USAGE_ACTIVITY.ranges.filter((r) => r.days > 0).map((r) => (
                <Button key={r.id} size="sm" variant="ghost" onClick={() => preset(r.days)}>{r.label}</Button>
              ))}
          </div>
          <div ref={gridRef} data-date-grid="" className="grid grid-cols-2 gap-4 max-sm:grid-cols-1" onKeyDown={onGridKey}>
            {months.map((month) => (
              <div key={toDay(month)} role="grid" aria-label={`${MONTHS[month.getMonth()]} ${month.getFullYear()}`}>
                <p className="mb-1 type-ui text-foreground">{MONTHS[month.getMonth()]} {month.getFullYear()}</p>
                <div className="grid grid-cols-7" role="row">
                  {WEEKDAYS.map((w) => <span key={w} className="text-center type-caption text-subtle-foreground" aria-hidden>{w.slice(0, 1)}</span>)}
                </div>
                <div className="grid grid-cols-7">
                  {daysOf(month).map((d, i) => {
                    if (!d) return <span key={`e${i}`} />;
                    const iso = toDay(d);
                    const disabled = maxDay !== undefined && iso > maxDay;
                    const start = apply ? (anchorDay ?? draft[0]) : (anchorDay ?? from);
                    const end = apply ? (anchorDay ?? draft[1]) : (anchorDay ? anchorDay : to);
                    const lo = start < end ? start : end;
                    const hi = start < end ? end : start;
                    const inRange = !disabled && iso >= lo && iso <= hi;
                    const on = iso === focusDay;
                    const today = iso === toDay(new Date());
                    const single = lo === hi;
                    return (
                      <button key={iso} type="button" role="gridcell" data-day={iso} tabIndex={on ? 0 : -1} disabled={disabled} aria-selected={inRange} aria-current={today ? 'date' : undefined} aria-label={iso}
                        onClick={() => pick(iso)}
                        className={cn(
                          'h-7 text-xs tabular-nums focus-ring',
                          inRange ? 'bg-overlay-selected text-foreground-strong' : 'text-foreground hover:bg-overlay-hover',
                          inRange && (single || iso === lo) && 'rounded-l-full',
                          inRange && (single || iso === hi) && 'rounded-r-full',
                          !inRange && 'rounded-full',
                          today && 'ring-1 ring-inset ring-foreground',
                          disabled && 'text-subtle-foreground hover:bg-transparent',
                        )}>
                        {d.getDate()}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Input size="sm" aria-label="From" value={typedFrom} onChange={(e) => setTypedFrom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { if (apply) confirm(); else applyTyped(); } }} className="w-36" />
            <span className="text-muted-foreground" aria-hidden>–</span>
            <Input size="sm" aria-label="To" value={typedTo} onChange={(e) => setTypedTo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { if (apply) confirm(); else applyTyped(); } }} className="w-36" />
            {apply ? (
              <>
                <Button size="sm" variant="primary" data-testid="range-apply" onClick={confirm}>{apply.applyLabel}</Button>
                <Button size="sm" variant="ghost" data-testid="range-cancel" onClick={() => setOpen(false)}>{apply.cancelLabel}</Button>
              </>
            ) : <Button size="sm" variant="secondary" onClick={applyTyped}>Apply</Button>}
          </div>
        </div>
      </Popover>
    </>
  );
}
