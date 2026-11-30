import { UNITS } from '#config';
import type { TimeDay } from '@idx/protocol/time-ledger';

/**
 * The one agent-working figure: wall-clock time with at least one agent running. Every place that shows "Agents working" calls this, so two
 * different totals for the same thing cannot exist. The per-chat sum (`agent`) is a different measure and is only ever shown as agent hours.
 */
export function agentWorkingMs(totals: { agentWall: number }): number {
  return totals.agentWall;
}

/*
 * ticket 1183: pure helper for the Time region. Days that ended before the ledger began recording are one hatched block each in the week view, which
 * filled the chart with stripes that say nothing. They are told apart here so the chart can say it once ("Before recording began") and draw only the days that
 * have a measurement. The host's numbers are not changed: these days stay in the unrecorded total.
 */
/** Tiles on the Time card, always in the legend's order (You, Agents, Waiting) so the order never changes with the data. A zero is hidden when something else was measured. */
export function timeTiles(t: { focus: number; agent: number; wait: number }): Array<'focus' | 'agent' | 'wait'> {
  const rows = [
    ['focus', t.focus],
    ['agent', t.agent],
    ['wait', t.wait],
  ] as const;
  const live = rows.filter(([, ms]) => ms >= UNITS.secondMs);
  return (live.length > 0 ? live : rows).map(([id]) => id);
}

export function splitBeforeRecording(days: readonly TimeDay[], since: number | null): { before: TimeDay[]; shown: TimeDay[] } {
  if (since === null) return { before: [], shown: [...days] };
  const first = days.findIndex((d) => d.end > since);
  const cut = first === -1 ? days.length : first;
  return { before: days.slice(0, cut), shown: days.slice(cut) };
}
