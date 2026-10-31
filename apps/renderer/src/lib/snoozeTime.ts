import { COMPACT_TIME, DAY_MS, LIST_CAPS, SNOOZE, type SnoozePresetId } from '#config';

/*
 * ticket 698: the clock side of Snooze. Pure (the clock is passed in), local time. Presets are the `SNOOZE.presets` rows, so a new preset is one
 * row in config.ts. `snoozeWakeAt` returns the time to wake at (ms), null for "Until it replies", or 'pick' when the person must choose a time.
 */
const pad = (n: number): string => String(n).padStart(2, '0');
const at = (base: number, dayOffset: number, hour: number, minute: number): number => {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
};

export function snoozeWakeAt(id: SnoozePresetId, now: number): number | null | 'pick' {
  const p = SNOOZE.presets.find((x) => x.id === id);
  if (!p) return 'pick';
  switch (p.kind) {
    case 'in': return now + p.ms;
    case 'clock': { const t = at(now, 0, p.hour, p.minute); return t - now >= SNOOZE.minLeadMs ? t : now + p.fallbackMs; }
    case 'tomorrow': return at(now, 1, p.hour, p.minute);
    case 'reply': return null;
    case 'pick': return 'pick';
  }
}

const startOfDay = (ts: number): number => at(ts, 0, 0, 0);

/** A wake time in words for rows and toasts: "18:00" (today), "Tomorrow 09:00", "Mon 09:00" (within the week), "12 Oct 09:00"; null = "Until it replies". */
export function wakeWords(wakeAt: number | null, now: number): string {
  if (wakeAt === null) return SNOOZE.copy.untilReply;
  const d = new Date(wakeAt);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = Math.round((startOfDay(wakeAt) - startOfDay(now)) / DAY_MS);
  if (days <= 0) return SNOOZE.copy.until(hm);
  if (days === 1) return SNOOZE.copy.until(`${SNOOZE.copy.tomorrow} ${hm}`);
  if (days < LIST_CAPS.weekdayWithinDays) return SNOOZE.copy.until(`${COMPACT_TIME.weekdays[d.getDay()]} ${hm}`);
  return SNOOZE.copy.until(`${d.getDate()} ${COMPACT_TIME.months[d.getMonth()]} ${hm}`);
}

/** `<input type="datetime-local">` value (local, to the minute) for a time. */
export const toLocalInput = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** A picked time: its ms, or the plain reason it cannot be used. */
export function pickedWakeAt(value: string, now: number): { ok: true; at: number } | { ok: false; reason: string } {
  const t = new Date(value).getTime();
  if (!Number.isFinite(t) || t < now + SNOOZE.minLeadMs) return { ok: false, reason: SNOOZE.copy.pickPast };
  if (t > now + SNOOZE.maxDays * DAY_MS) return { ok: false, reason: SNOOZE.copy.pickFar(SNOOZE.maxDays) };
  return { ok: true, at: t };
}
