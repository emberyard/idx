import { NIGHTLY_CHANNEL } from './config.js';

const L = NIGHTLY_CHANNEL.label;

/** What the label builder reads from a build record. `buildOfDay` and `baseVersion` are absent on an older manifest. */
export interface NightlyLabelInput {
  builtAt: string;
  buildOfDay?: number | undefined;
  baseVersion?: string | undefined;
  sha?: string | undefined;
  prCount?: number | undefined;
  /** IANA zone for the date; the person's own zone when left out (tests pin one). */
  timeZone?: string | undefined;
}

export interface NightlyLabel {
  /** "0.1.98-nightly.20261215.1" (base version, local date, build of the day); with no base version or no build number "Nightly 3 Dec · build 4" / "Nightly 3 Dec · 14:05". Never the commit id. */
  title: string;
  /** "2 changes", or null when the number of changes is not known. */
  changes: string | null;
  /** Hover / About / Diagnostics: base version and short commit id ("0.1.90 · bf84164c0"), whatever is known. */
  detail: string;
  /** Orders builds: later builds sort higher as plain strings ("20261203-0004"). */
  sortKey: string;
}

interface Local { y: number; mo: number; d: number; h: number; mi: number }

function localParts(ms: number, timeZone: string | undefined): Local {
  const parts = new Intl.DateTimeFormat('en-GB', { ...(timeZone ? { timeZone } : {}), year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const n = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: n('year'), mo: n('month'), d: n('day'), h: n('hour'), mi: n('minute') };
}

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * IDX-1630: the readable name of a Nightly build. Pure. Date in local time plus the count of Nightly builds that day; with no build
 * number (an old manifest) the time of day takes its place, so two builds still differ. An unreadable `builtAt` gives the plain name.
 */
export function nightlyLabel(i: NightlyLabelInput): NightlyLabel {
  const ms = Date.parse(i.builtAt);
  const detail = [i.baseVersion, i.sha ? i.sha.slice(0, 9) : undefined].filter((x): x is string => !!x).join(L.sep);
  const changes = typeof i.prCount === 'number' && i.prCount >= 0 ? L.changes(i.prCount) : null;
  if (!Number.isFinite(ms)) return { title: L.name, changes, detail, sortKey: '' };
  const t = localParts(ms, i.timeZone);
  const day = `${t.d} ${L.months[t.mo - 1] ?? ''}`;
  const hasBuild = typeof i.buildOfDay === 'number' && Number.isInteger(i.buildOfDay) && i.buildOfDay > 0;
  const tail = hasBuild ? L.build(i.buildOfDay as number) : `${two(t.h)}:${two(t.mi)}`;
  const date8 = `${t.y}${two(t.mo)}${two(t.d)}`;
  const order = hasBuild ? String(i.buildOfDay).padStart(4, '0') : `t${two(t.h)}${two(t.mi)}`;
  const title = hasBuild && i.baseVersion ? L.version(i.baseVersion, date8, i.buildOfDay as number) : `${L.name} ${day}${L.sep}${tail}`;
  return { title, changes, detail, sortKey: `${date8}-${order}` };
}

/** Oldest first. Builds from different days order by time; the build number breaks a tie inside a day. */
export function compareNightly(a: NightlyLabelInput, b: NightlyLabelInput): number {
  const d = Date.parse(a.builtAt) - Date.parse(b.builtAt);
  if (Number.isFinite(d) && d !== 0) return d < 0 ? -1 : 1;
  return (a.buildOfDay ?? 0) - (b.buildOfDay ?? 0);
}
