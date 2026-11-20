/** One date shape for the Activity page: day, short month, year, in the person's locale. */
export const ACTIVITY_DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

export function activityDay(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, ACTIVITY_DAY);
}

const yearOf = (ts: number): number => new Date(ts).getFullYear();

/** A range reads "14 – 20 Nov"; the year appears only when the range crosses a year ("30 Dec 2026 – 2 Jan 2027"). */
export function activityDayRange(from: number, to: number): string {
  if (activityDay(from) === activityDay(to)) return activityDay(from);
  if (yearOf(from) !== yearOf(to)) return `${activityDay(from)} – ${activityDay(to)}`;
  const dm = (ts: number): string => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const sameMonth = new Date(from).getMonth() === new Date(to).getMonth();
  return `${sameMonth ? new Date(from).toLocaleDateString(undefined, { day: 'numeric' }) : dm(from)} – ${dm(to)}`;
}

/** A lane row's name: "Wed 18". The year is added only when the range crosses a year. */
export function activityLaneDay(ts: number, crossesYear: boolean): string {
  return new Date(ts).toLocaleDateString(undefined, crossesYear ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric' });
}

export const rangeCrossesYear = (stamps: readonly number[]): boolean => stamps.length > 0 && stamps.some((t) => yearOf(t) !== yearOf(stamps[0]!));

export interface AxisLabel {
  /** The day number, shown under a bar (empty when this bar is skipped to keep the axis readable). */
  day: string;
  /** The short month, on the first bar and wherever the month changes; drawn on its own line, never cut. */
  month: string | null;
}

/**
 * Axis labels for one bar per day. The day number sits under every `stride`-th bar (so at most `maxLabels` show), always under the first bar
 * and a month change; the month name is a second line under it, never cut with an ellipsis. The full date lives in each bar's tooltip.
 */
export function axisLabels(stamps: readonly number[], maxLabels: number): AxisLabel[] {
  const stride = Math.max(1, Math.ceil(stamps.length / Math.max(1, maxLabels)));
  return stamps.map((ts, i) => {
    const d = new Date(ts);
    const newMonth = i === 0 || new Date(stamps[i - 1]!).getMonth() !== d.getMonth();
    const show = newMonth || i % stride === 0;
    return {
      day: show ? d.toLocaleDateString(undefined, { day: 'numeric' }) : '',
      month: newMonth ? d.toLocaleDateString(undefined, { month: 'short' }) : null,
    };
  });
}
