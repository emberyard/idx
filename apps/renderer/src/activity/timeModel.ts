import type { TimeDay } from '@idx/protocol/time-ledger';

/*
 * ticket 1183: pure helper for the Time region. Days that ended before the ledger began recording are one hatched block each in the week view, which
 * filled the chart with stripes that say nothing. They are told apart here so the chart can say it once ("Before recording began") and draw only the days that
 * have a measurement. The host's numbers are not changed: these days are still in the totals as "Not measured".
 */
export function splitBeforeRecording(days: readonly TimeDay[], since: number | null): { before: TimeDay[]; shown: TimeDay[] } {
  if (since === null) return { before: [], shown: [...days] };
  const first = days.findIndex((d) => d.end > since);
  const cut = first === -1 ? days.length : first;
  return { before: days.slice(0, cut), shown: days.slice(cut) };
}
