import { DATE_TIME } from '#config';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { type ComponentProps, type FocusEvent, type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Button, IconButton } from './Button';
import {
  type Bounds,
  type DateTimeMode,
  type QuickId,
  type When,
  QUICK,
  addDays,
  dayInRange,
  firstAllowedTime,
  formatClock,
  formatDayLong,
  formatMonth,
  formatWhen,
  fromDate,
  fromStored,
  interpret,
  monthCells,
  parseDay,
  quickStored,
  timeAllowed,
  timeIds,
  toDay,
  toHm,
  weekdayHeads,
  weekStartsOn,
  whenToDate,
  withinBounds,
} from './dateTimeParse';
import { Input } from './Input';
import { Listbox, jumpActive, moveActive } from './Listbox';
import { Popover } from './Popover';

/** One variant per mode. Sizes match a text field (32 and 28). */
export const DATE_TIME_VARIANTS = ['datetime', 'date'] as const;
export const DATE_TIME_SIZE_TOKENS = { md: 'input', sm: 'input-sm' } as const;

const heights = { md: 'h-input', sm: 'h-input-sm' } as const;
type Size = keyof typeof heights;

const UNREADABLE = 'Could not read that. Try 14:30 or tomorrow 9am.';
const RANGE_TIME = 'Choose a time inside the range.';
const RANGE_DATE = 'Choose a date inside the range.';

export interface DateTimeProps {
  /** Accessible name ("Wake at", "When"). */
  label: string;
  /** `YYYY-MM-DDTHH:mm` local, or `YYYY-MM-DD` in date mode. Empty is no value. */
  value: string;
  onValueChange: (value: string) => void;
  mode?: DateTimeMode | undefined;
  min?: string | undefined;
  max?: string | undefined;
  /** Snooze shortcuts. Off by default, and hidden in date mode. */
  quick?: boolean | undefined;
  disabled?: boolean | undefined;
  invalid?: boolean | undefined;
  /** Frozen clock for shortcuts and "today". Defaults to the moment the field mounted. */
  now?: Date | undefined;
  /** Display locale. Defaults to the runtime locale. */
  locale?: string | undefined;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  id?: string | undefined;
  name?: string | undefined;
  'aria-invalid'?: ComponentProps<'input'>['aria-invalid'] | undefined;
  'aria-describedby'?: string | undefined;
  onBlur?: ((event: FocusEvent<HTMLInputElement>) => void) | undefined;
  testId?: string | undefined;
  size?: Size | undefined;
  className?: string | undefined;
  placeholder?: string | undefined;
  /** Extra attributes on the text field, such as `data-snooze-time`. */
  markers?: Record<string, string> | undefined;
}

/**
 * A date and time field. Closed, it shows a human date in the person's locale. Open, it is a month grid and a list of
 * times. Typed text ("tomorrow 9am", "14:30", an ISO stamp) is read as they type. The stored value stays
 * `YYYY-MM-DDTHH:mm` or `YYYY-MM-DD`, so a caller can keep the same string it already saves.
 */
export function DateTime({
  label,
  value,
  onValueChange,
  mode = 'datetime',
  min,
  max,
  quick = false,
  disabled = false,
  invalid = false,
  now: nowProp,
  locale: localeProp,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  id,
  name,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  onBlur: onBlurProp,
  testId,
  size = 'md',
  className,
  placeholder,
  markers,
}: DateTimeProps) {
  const locale = localeProp ?? (typeof navigator !== 'undefined' ? navigator.language : 'en');
  const frozen = useRef(new Date());
  const now = nowProp ?? frozen.current;
  const bounds: Bounds = { min, max };
  const anchor = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLButtonElement>(null);
  const keepGridFocus = useRef(false);
  const panelId = useId();
  const timeListId = useId();
  const errorId = useId();
  const [uncontrolled, setUncontrolled] = useState(defaultOpen);
  const open = openProp ?? uncontrolled;
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<'unreadable' | 'range' | null>(null);
  const seed = parseDay(value) ?? now;
  const [focusDay, setFocusDay] = useState(() => toDay(seed));
  const [timeId, setTimeId] = useState(() => {
    const w = fromStored(value);
    return w?.hasTime ? toHm(whenToDate(w)) : toHm(now);
  });
  const [cursor, setCursor] = useState(() => new Date(seed.getFullYear(), seed.getMonth(), 1));
  const seen = useRef(value);
  if (seen.current !== value) {
    seen.current = value;
    const day = parseDay(value);
    if (day) {
      setFocusDay(toDay(day));
      const w = fromStored(value);
      if (w?.hasTime) setTimeId(toHm(whenToDate(w)));
    }
  }

  const formatted = formatWhen(value, locale, mode);
  const shown = draft ?? (formatted || value);
  const storedWhen = fromStored(value);
  const around: When = storedWhen
    ? { ...storedWhen, hh: storedWhen.hasTime ? storedWhen.hh : now.getHours(), mm: storedWhen.hasTime ? storedWhen.mm : now.getMinutes(), hasTime: true }
    : fromDate(now, true);
  const weekStart = weekStartsOn(locale);
  const cells = monthCells(cursor, weekStart);
  const heads = weekdayHeads(locale, weekStart);
  const monthLabel = formatMonth(cursor, locale);
  const selectedIso = storedWhen ? toDay(whenToDate(storedWhen)) : '';
  const todayIso = toDay(now);
  const showQuick = quick && mode === 'datetime';
  const slots = (mode === 'datetime' ? timeIds(timeId) : []).filter((hm) => timeAllowed(focusDay, hm, min, max)).map((hm) => ({ id: hm, label: formatClock(hm, locale) }));
  const activeTime = slots.some((s) => s.id === timeId) ? timeId : (slots[0]?.id ?? null);
  const errorText = problem === 'unreadable' ? UNREADABLE : problem === 'range' ? (mode === 'date' ? RANGE_DATE : RANGE_TIME) : null;
  const flagged = invalid || ariaInvalid === true || ariaInvalid === 'true' || problem !== null;
  const described = [ariaDescribedBy, errorText ? errorId : undefined].filter(Boolean).join(' ') || undefined;

  function setOpen(next: boolean) {
    if (disabled) return;
    if (next) {
      const day = parseDay(focusDay);
      if (day) setCursor(new Date(day.getFullYear(), day.getMonth(), 1));
    }
    onOpenChange?.(next);
    if (openProp === undefined) setUncontrolled(next);
  }

  function emit(stored: string) {
    setDraft(null);
    setProblem(null);
    if (stored !== value) onValueChange(stored);
  }

  function moveFocus(next: Date) {
    keepGridFocus.current = true;
    setFocusDay(toDay(next));
    setCursor(new Date(next.getFullYear(), next.getMonth(), 1));
  }

  function shiftCursor(months: number) {
    const base = parseDay(focusDay) ?? cursor;
    const target = new Date(base.getFullYear(), base.getMonth() + months, 1);
    const dim = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    moveFocus(new Date(target.getFullYear(), target.getMonth(), Math.min(base.getDate(), dim)));
  }

  function chooseDay(iso: string) {
    if (!dayInRange(iso, min, max)) return;
    if (mode === 'date') {
      emit(iso);
      setOpen(false);
      return;
    }
    const hm = timeAllowed(iso, timeId, min, max) ? timeId : firstAllowedTime(iso, min, max);
    if (!hm) return;
    setTimeId(hm);
    setFocusDay(iso);
    emit(`${iso}T${hm}`);
    document.getElementById(timeListId)?.focus();
  }

  function commitTime(hm: string) {
    if (!timeAllowed(focusDay, hm, min, max)) return;
    emit(`${focusDay}T${hm}`);
  }

  function onType(text: string) {
    setDraft(text);
    if (text.trim() === '') {
      setProblem(null);
      if (value !== '') onValueChange('');
      return;
    }
    if (text === formatWhen(value, locale, mode)) {
      setProblem(null);
      return;
    }
    const result = interpret(text, around, mode, bounds);
    if (!result.ok) {
      setProblem(null);
      return;
    }
    if (result.stored !== value) onValueChange(result.stored);
    setProblem(result.outOfRange ? 'range' : null);
  }

  function commit(text: string, close: boolean) {
    if (text.trim() === '') {
      setProblem(null);
      setDraft(null);
      if (value !== '') onValueChange('');
      if (close) setOpen(false);
      return;
    }
    if (text === formatWhen(value, locale, mode)) {
      setProblem(null);
      setDraft(null);
      if (close) setOpen(false);
      return;
    }
    const result = interpret(text, around, mode, bounds);
    if (!result.ok) {
      setProblem('unreadable');
      return;
    }
    if (result.stored !== value) onValueChange(result.stored);
    if (result.outOfRange) {
      setProblem('range');
      return;
    }
    setProblem(null);
    setDraft(null);
    if (close) setOpen(false);
  }

  function onInputKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.altKey || e.metaKey || e.ctrlKey || disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else dayRef.current?.focus();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commit(e.currentTarget.value, true);
      return;
    }
    if (e.key === 'Escape' && !open) {
      e.preventDefault();
      setDraft(null);
      setProblem(null);
    }
  }

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const cur = parseDay(focusDay);
    if (!cur) return;
    if (e.key === 'ArrowRight') moveFocus(addDays(cur, 1));
    else if (e.key === 'ArrowLeft') moveFocus(addDays(cur, -1));
    else if (e.key === 'ArrowDown') moveFocus(addDays(cur, 7));
    else if (e.key === 'ArrowUp') moveFocus(addDays(cur, -7));
    else if (e.key === 'PageDown') shiftCursor(e.shiftKey ? DATE_TIME.monthCount : 1);
    else if (e.key === 'PageUp') shiftCursor(e.shiftKey ? -DATE_TIME.monthCount : -1);
    else if (e.key === 'Home' || e.key === 'End') {
      const back = (cur.getDay() - weekStart + 7) % 7;
      moveFocus(addDays(cur, e.key === 'Home' ? -back : -back + 6));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      chooseDay(focusDay);
      return;
    } else return;
    e.preventDefault();
  }

  function stepTime(next: string | null) {
    if (next) setTimeId(next);
  }
  function onTimeKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowDown') stepTime(moveActive(slots, activeTime, 1));
    else if (e.key === 'ArrowUp') stepTime(moveActive(slots, activeTime, -1));
    else if (e.key === 'PageDown') stepTime(jumpActive(slots, activeTime, 'pageDown'));
    else if (e.key === 'PageUp') stepTime(jumpActive(slots, activeTime, 'pageUp'));
    else if (e.key === 'Home') stepTime(jumpActive(slots, activeTime, 'first'));
    else if (e.key === 'End') stepTime(jumpActive(slots, activeTime, 'last'));
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (activeTime) {
        commitTime(activeTime);
        setOpen(false);
      }
      return;
    } else return;
    e.preventDefault();
  }

  useLayoutEffect(() => {
    if (!keepGridFocus.current) return;
    keepGridFocus.current = false;
    document.getElementById(panelId)?.querySelector<HTMLElement>(`[data-date="${CSS.escape(focusDay)}"]`)?.focus();
  }, [focusDay, cursor, panelId]);

  const rows: Array<Array<{ iso: string | null }>> = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div ref={anchor} data-kit="date-time" data-variant={mode} data-size={size} data-open={open || undefined} className={cn('relative w-full', heights[size])}>
        <Input
          {...(markers ?? {}) as ComponentProps<typeof Input>}
          ref={inputRef}
          id={id}
          name={name}
          data-testid={testId}
          role="combobox"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-autocomplete="none"
          aria-invalid={flagged || undefined}
          aria-describedby={described}
          disabled={disabled}
          size={size}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={shown}
          onChange={(e) => onType(e.target.value)}
          onFocus={(e) => {
            if (draft === null) setDraft(formatted || value);
            const el = e.currentTarget;
            requestAnimationFrame(() => el.select());
          }}
          onBlur={(e) => {
            commit(e.currentTarget.value, false);
            onBlurProp?.(e);
          }}
          onKeyDown={onInputKey}
          className="h-full w-full pl-3 pr-8"
        />
        <IconButton
          label={mode === 'date' ? 'Choose a date' : 'Choose a date and time'}
          variant="quiet"
          size="xs"
          tooltip={false}
          tabIndex={-1}
          disabled={disabled}
          className="absolute top-1/2 right-0.5 -translate-y-1/2"
          onClick={() => setOpen(!open)}
        >
          <Calendar aria-hidden />
        </IconButton>
      </div>
      {errorText ? <p id={errorId} role="alert" className="type-meta text-danger-text">{errorText}</p> : null}
      <Popover open={open && !disabled} onOpenChange={setOpen} anchorRef={anchor} label={label} initialFocusRef={dayRef} id={panelId} className="p-3">
        <div className="flex flex-col gap-3">
          {showQuick ? (
            <div className="flex max-w-sm flex-wrap gap-1">
              {QUICK.map((q) => {
                const stored = quickStored(q.id as QuickId, now);
                return (
                  <Button key={q.id} variant="quiet" size="sm" disabled={!withinBounds(stored, 'datetime', min, max)} onClick={() => { emit(stored); setOpen(false); }}>
                    {q.label}
                  </Button>
                );
              })}
            </div>
          ) : null}
          <div className="flex items-start gap-3">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1">
                <p aria-hidden className="min-w-0 flex-1 type-ui text-foreground">{monthLabel}</p>
                <IconButton label="Previous month" variant="quiet" size="sm" onClick={() => shiftCursor(-1)}><ChevronLeft aria-hidden /></IconButton>
                <IconButton label="Next month" variant="quiet" size="sm" onClick={() => shiftCursor(1)}><ChevronRight aria-hidden /></IconButton>
              </div>
              <div role="grid" aria-label={monthLabel} onKeyDown={onGridKey}>
                <div role="row" aria-hidden className="grid grid-cols-7">
                  {heads.map((head, i) => <span key={i} className="grid h-7 w-7 place-items-center type-meta text-subtle-foreground">{head}</span>)}
                </div>
                {rows.map((row, r) => (
                  <div key={r} role="row" className="grid grid-cols-7">
                    {row.map((cell, c) => {
                      if (!cell.iso) return <span key={`e${c}`} className="h-7 w-7" />;
                      const iso = cell.iso;
                      const out = !dayInRange(iso, min, max);
                      const selected = iso === selectedIso;
                      const on = iso === focusDay;
                      return (
                        <button
                          key={iso}
                          ref={on ? dayRef : undefined}
                          type="button"
                          role="gridcell"
                          data-date={iso}
                          tabIndex={on ? 0 : -1}
                          aria-disabled={out || undefined}
                          aria-selected={selected || undefined}
                          aria-current={iso === todayIso ? 'date' : undefined}
                          aria-label={formatDayLong(iso, locale)}
                          onClick={() => chooseDay(iso)}
                          className={cn(
                            'grid h-7 w-7 place-items-center rounded-full text-xs tabular-nums focus-ring',
                            selected && 'bg-overlay-selected text-foreground-strong',
                            !selected && !out && 'text-foreground hover:bg-overlay-hover',
                            out && 'text-subtle-foreground',
                            iso === todayIso && 'ring-1 ring-inset ring-foreground',
                          )}
                        >
                          {parseDay(iso)?.getDate()}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
            {mode === 'datetime' ? (
              <div className="flex w-36 shrink-0 flex-col gap-1">
                <p aria-hidden className="type-meta text-subtle-foreground">Time</p>
                <Listbox
                  id={timeListId}
                  label="Time"
                  tabIndex={0}
                  options={slots}
                  activeId={activeTime}
                  onActiveChange={setTimeId}
                  onSelect={(hm) => { commitTime(hm); setOpen(false); }}
                  onKeyDown={onTimeKey}
                  emptyText="No times"
                  className="max-h-56 overflow-y-auto"
                />
              </div>
            ) : null}
          </div>
        </div>
      </Popover>
    </div>
  );
}
