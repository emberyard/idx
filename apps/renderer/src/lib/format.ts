import { AGE_LABELS, COMPACT_TIME, DAY_MS, LIST_CAPS, RENDERER, UNITS, WORDS } from '#config';
import { preload } from '../host/preload';

export function formatDuration(ms: number): string {
  const { secondMs, secondsPerMinute: perMin, minutesPerHour: perHour } = UNITS;
  const s = Math.max(0, Math.round(ms / secondMs));
  if (s < perMin) return `${s}s`;
  const m = Math.floor(s / perMin);
  if (m < perHour) return `${m}m ${s % perMin}s`;
  const h = Math.floor(m / perHour);
  // A clock that says "9447h" is not a duration anyone can use. After two days, count days.
  if (h < UNITS.hoursBeforeDays) return `${h}h ${m % perHour}m`;
  const d = Math.floor(h / UNITS.hoursPerDay);
  return `${d}d ${h % UNITS.hoursPerDay}h`;
}

/**
 * ticket 1179 (polish R10 / I7): the elapsed time of a working chat. Seconds only while they still matter: "42s", "4m 07s" (under 10 minutes),
 * "16m" (a minute figure only, so nothing ticks every second past ten minutes), "1h 05m", "2d 3h".
 */
export function formatElapsed(ms: number): string {
  const { secondMs, secondsPerMinute: perMin, minutesPerHour: perHour } = UNITS;
  const s = Math.max(0, Math.floor(ms / secondMs));
  if (s < perMin) return `${s}s`;
  const m = Math.floor(s / perMin);
  if (m < UNITS.elapsedSecondsUnderMinutes) return `${m}m ${String(s % perMin).padStart(2, '0')}s`;
  if (m < perHour) return `${m}m`;
  const h = Math.floor(m / perHour);
  if (h < UNITS.hoursBeforeDays) return `${h}h ${String(m % perHour).padStart(2, '0')}m`;
  const d = Math.floor(h / UNITS.hoursPerDay);
  return `${d}d ${h % UNITS.hoursPerDay}h`;
}

/** The same clock with a space in each unit, for a sentence: "3 h 44 m". */
export function formatDurationWords(ms: number): string {
  return formatDuration(ms).replace(/(\d+)([hms])/g, '$1 $2');
}

/** 950 · 7.3k · 1.3M (one decimal, trailing .0 dropped). */
export function formatTokens(n: number): string {
  const short = (v: number, unit: string) => `${v.toFixed(1).replace(/\.0$/, '')}${unit}`;
  if (n >= UNITS.million) return short(n / UNITS.million, 'M');
  if (n >= UNITS.thousand) return short(n / UNITS.thousand, 'k');
  return String(Math.round(n));
}

/** $1.23 · $0.05 · <$0.01 · $0.00 */
export function formatUsd(v: number): string {
  if (v > 0 && v < RENDERER.costShownMinUsd) return '<$0.01';
  return `$${v.toFixed(2)}`;
}

/** ticket 63: "just now" / "5m ago" / "3d ago" for a list row's secondary text. */
export function relativeAge(ms: number): string {
  return backupAge(ms);
}

/** A backup's age in a sentence. Zero seconds is "just now", never "now ago". */
export function backupAge(ms: number): string {
  const age = formatAge(ms);
  return age === 'now' ? 'just now' : `${age} ago`;
}

/** A silence long enough to say aloud: "6 m", "1 h". One unit, with a space, for a sentence. */
export function formatQuietFor(ms: number): string {
  const m = Math.max(1, Math.round(ms / UNITS.minuteMs));
  // N10-81-09: plain words, not unit letters ("1 hour", "6 min", "2 days").
  if (m < UNITS.minutesPerHour) return `${m} min`;
  const h = Math.max(1, Math.round(m / UNITS.minutesPerHour));
  if (h < UNITS.hoursBeforeDays) return `${h} ${h === 1 ? 'hour' : 'hours'}`;
  const d = Math.round(h / UNITS.hoursPerDay);
  return `${d} ${d === 1 ? 'day' : 'days'}`;
}

export function formatAge(ms: number): string {
  const { minuteMs, minutesPerHour: perHour, hoursPerDay: perDay } = UNITS;
  const m = Math.floor(ms / minuteMs);
  if (m < 1) return 'now';
  if (m < perHour) return `${m}m`;
  const h = Math.floor(m / perHour);
  if (h < perDay) return `${h}h`;
  const d = Math.floor(h / perDay);
  if (d < AGE_LABELS.monthDays) return `${d}d`;
  if (d < AGE_LABELS.yearDays) return `${Math.floor(d / AGE_LABELS.monthDays)}mo`;
  return `${Math.floor(d / AGE_LABELS.yearDays)}y`;
}

/** An age on an Inbox row, the one short form of both devices (`WORDS.age`): "now", "4 min", "2 hr", "3 days". */
export function ageWords(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / UNITS.minuteMs);
  if (m < 1) return WORDS.age.now;
  if (m < UNITS.minutesPerHour) return WORDS.age.minutes(m);
  const h = Math.floor(m / UNITS.minutesPerHour);
  return h < UNITS.hoursPerDay ? WORDS.age.hours(h) : WORDS.age.days(Math.floor(h / UNITS.hoursPerDay));
}

/** How long something has run: seconds under a minute ("23s"), then the age words. */
export const ranWords = (ms: number): string => (ms < UNITS.minuteMs ? formatElapsed(ms) : ageWords(ms));

const pad = (n: number): string => String(n).padStart(2, '0');
const startOfDay = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/**
 * ticket 411, the one "when" format (sidebar secondary line, Archive dates): "Today 08:01", "Yesterday 22:10", "Mon 14:20"
 * (within LIST_CAPS.weekdayWithinDays), "12 Oct" (this year), "12 Oct 2025" (older). Local time; a future time reads as today.
 */
export function compactTime(ts: number, now: number): string {
  const d = new Date(ts);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY_MS);
  if (days <= 0) return `${COMPACT_TIME.today} ${hm}`;
  if (days === 1) return `${COMPACT_TIME.yesterday} ${hm}`;
  if (days < LIST_CAPS.weekdayWithinDays) return `${COMPACT_TIME.weekdays[d.getDay()]} ${hm}`;
  const dm = `${d.getDate()} ${COMPACT_TIME.months[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? dm : `${dm} ${d.getFullYear()}`;
}

/** ticket 1264 (sweep 25): a moment in the app's plain words for hover text: "Today 06:11", "Yesterday 21:40", "Tue 09:02", "4 Nov 16:20" (never a machine date). */
export function plainWhen(ts: number, now: number = Date.now()): string {
  const c = compactTime(ts, now);
  if (/\d:\d\d$/.test(c)) return c;
  const d = new Date(ts);
  return `${c} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** ticket 2002: a moment still to come, in the same plain words: "Today 09:00", "Tomorrow 09:00", "Tue 09:00", "4 Nov 09:00". */
export function plainNext(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / DAY_MS);
  if (days <= 0) return `${COMPACT_TIME.today} ${hm}`;
  if (days === 1) return `${COMPACT_TIME.tomorrow} ${hm}`;
  if (days < LIST_CAPS.weekdayWithinDays) return `${COMPACT_TIME.weekdays[d.getDay()]} ${hm}`;
  return `${d.getDate()} ${COMPACT_TIME.months[d.getMonth()]}${d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`} ${hm}`;
}

const GLYPH: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥', ctrl: '⌃', enter: '↵', up: '↑', down: '↓', left: '←', right: '→', esc: 'Esc', tab: '⇥', plus: '+', backspace: '⌫', space: 'Space' };
/** Off macOS the chord is spelled in words (`Ctrl+Shift+U`). Glyphs are a Mac habit. */
const WORD: Record<string, string> = { mod: 'Ctrl', shift: 'Shift', alt: 'Alt', ctrl: 'Ctrl', enter: 'Enter', up: 'Up', down: 'Down', left: 'Left', right: 'Right', esc: 'Esc', tab: 'Tab', plus: '+', backspace: 'Backspace', space: 'Space' };

/** The running window's platform. Tests and a missing bridge stay on macOS. */
export function uiPlatform(): string {
  try { return preload().platform ?? 'darwin'; } catch { return 'darwin'; }
}

export function formatShortcut(keys: string, platform?: string): string {
  const p = platform ?? uiPlatform();
  const table = p === 'darwin' ? GLYPH : WORD;
  const parts = keys.split('+').map((k) => table[k] ?? (k.length === 1 ? k.toUpperCase() : k));
  return p === 'darwin' ? parts.join('') : parts.join('+');
}

/** ticket 67: 512 B · 4.2 KB · 18.6 MB · 1.2 GB (binary units, as Finder's previews; one decimal). */
export function formatBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Math.max(0, n);
  let i = 0;
  while (v >= UNITS.kb && i < units.length - 1) { v /= UNITS.kb; i++; }
  return i === 0 ? `${Math.round(v)} B` : `${v.toFixed(1).replace(/\.0$/, '')} ${units[i]}`;
}

/** English plural of a count word: "match" → "matches", "entry" → "entries", "file" → "files". */
export function pluralWord(one: string): string {
  if (/(ch|sh|s|x|z)$/.test(one)) return `${one}es`;
  if (/[^aeiou]y$/.test(one)) return `${one.slice(0, -1)}ies`;
  return `${one}s`;
}

/** ticket 76: "1 step" · "3 steps" · "0 files" · "2 matches". Pass `many` for irregular words. */
export function plural(n: number, one: string, many?: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many ?? pluralWord(one)}`;
}

/**
 * ticket 1408: join phrases into one line of sentences ("Model: Opus 5.5. Effort: High. Most capable"). A phrase that already ends a
 * sentence (. ! ? … or :, before any closing quote or bracket) gets a space, never a second full stop ("…another agent.. Most capable").
 * Empty and missing phrases drop out. Use it for any hover or spoken label built from phrases whose words may already end a sentence.
 */
export function joinSentences(parts: ReadonlyArray<string | null | undefined | false>): string {
  let out = '';
  for (const raw of parts) {
    const p = typeof raw === 'string' ? raw.trim() : '';
    if (p === '') continue;
    out = out === '' ? p : `${out}${/[.!?…:]["'”’)\]]*$/u.test(out) ? ' ' : '. '}${p}`;
  }
  return out;
}
