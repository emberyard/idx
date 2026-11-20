/** One date shape for the Activity page: day, short month, year, in the person's locale. */
export const ACTIVITY_DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

export function activityDay(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, ACTIVITY_DAY);
}

export function activityDayRange(from: number, to: number): string {
  const a = activityDay(from);
  const b = activityDay(to);
  return a === b ? a : `${a} – ${b}`;
}

/** A bar's axis label: the day number, with the short month on the first bar and wherever the month changes. The full date lives in the tooltip. */
export function activityAxisDay(ts: number, prevTs: number | null): string {
  const d = new Date(ts);
  const newMonth = prevTs === null || new Date(prevTs).getMonth() !== d.getMonth();
  return d.toLocaleDateString(undefined, newMonth ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
}
