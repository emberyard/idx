import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { UNITS } from '@idx/protocol/config';

const T = PHONE_WEB.copy.time;
const MINUTE_S = UNITS.secondsPerMinute;
const HOUR_S = MINUTE_S * UNITS.minutesPerHour;
const DAY_S = HOUR_S * UNITS.hoursPerDay;

/** One plain relative time for every phone surface: "just now", "3 min ago", "2 hr ago", "4 days ago". */
export function relTime(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / UNITS.secondMs));
  if (s < MINUTE_S) return PHONE_WEB.copy.now;
  if (s < HOUR_S) return T.minAgo(Math.round(s / MINUTE_S));
  if (s < DAY_S) return T.hrAgo(Math.round(s / HOUR_S));
  return T.dayAgo(Math.round(s / DAY_S));
}

/** A clock time with its day: "1:50 PM today", "1:50 PM yesterday", else a short date. */
export function clockDay(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((start.getTime() - day.getTime()) / (DAY_S * UNITS.secondMs));
  if (diff === 0) return `${time} ${T.today}`;
  if (diff === 1) return `${time} ${T.yesterday}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

/** The time a working chat has run, ticking: "42s", "4m 07s", then minutes only ("16m"), "1h 05m". */
export function elapsedText(ms: number): string {
  const perMin = UNITS.secondsPerMinute;
  const s = Math.max(0, Math.floor(ms / UNITS.secondMs));
  if (s < perMin) return `${s}s`;
  const m = Math.floor(s / perMin);
  if (m < UNITS.elapsedSecondsUnderMinutes) return `${m}m ${String(s % perMin).padStart(2, '0')}s`;
  if (m < UNITS.minutesPerHour) return `${m}m`;
  const h = Math.floor(m / UNITS.minutesPerHour);
  if (h < UNITS.hoursBeforeDays) return `${h}h ${String(m % UNITS.minutesPerHour).padStart(2, '0')}m`;
  return `${Math.floor(h / UNITS.hoursPerDay)}d ${h % UNITS.hoursPerDay}h`;
}
