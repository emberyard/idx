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
