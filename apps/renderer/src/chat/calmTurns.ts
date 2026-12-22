import type { QuietItem } from './longChat';
import type { Lead, TimelineItem, WorkEntry } from './timeline';
import { workCounts } from './workSummary';

/**
 * ticket 1877 (prototype): a finished turn is one "Worked for …" line and the answer; a running turn is its words and one live line.
 * Pure: it only regroups the rows the timeline already built. The rows folded away are kept in order inside the fold.
 */
export interface TurnFoldItem {
  kind: 'turn-fold';
  id: string;
  /** null = the turn still runs (the steps sit beside the live line). */
  ms: number | null;
  live: boolean;
  steps: number;
  failed: number;
  lead?: Lead | undefined;
  /** Everything the fold holds, in order. */
  rows: QuietItem[];
  /** Failed steps: in view while the fold is closed. */
  failures: WorkEntry[];
}
export type CalmItem = QuietItem | TurnFoldItem;

const isWork = (i: QuietItem): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work';
const leadOf = (i: QuietItem): Lead | undefined => ('lead' in i ? i.lead : undefined);
const without = new WeakMap<object, QuietItem>();
function noLead(i: QuietItem): QuietItem {
  if (leadOf(i) === undefined) return i;
  let out = without.get(i);
  if (!out) { const { lead: _lead, ...rest } = i as Extract<TimelineItem, { kind: 'text' }>; out = rest as QuietItem; without.set(i, out); }
  return out;
}
const author = (l: Lead): string => [l.usage?.profileId ?? '', l.model?.id ?? l.model?.name ?? ''].join('|');
const failedEntries = (rows: readonly QuietItem[]): WorkEntry[] => rows.filter(isWork).flatMap((w) => {
  if (workCounts(w.entries, w.live).failed === 0) return [];
  return w.entries.filter((e) => e.kind === 'tool' && e.call.isError);
});

export function calmTurns(items: readonly QuietItem[]): CalmItem[] {
  const out: CalmItem[] = [];
  let last: string | null = null;
  let seg: QuietItem[] = [];
  const flush = (final: boolean): void => {
    if (seg.length === 0) return;
    const raw = seg.map(leadOf).find((l) => l !== undefined);
    // The agent, model and account are said only when they change (and "Continued on its own" always).
    let lead: Lead | undefined;
    if (raw) {
      const a = author(raw);
      const known = a !== '|';
      if (raw.self || (last !== null && known && a !== last)) lead = raw;
      if (known) last = a;
    }
    const rows = seg.map(noLead);
    seg = [];
    const answerAt = rows.findLastIndex((r) => r.kind === 'text' && r.answer !== undefined);
    if (answerAt < 0 && !final) { out.push(...rows); return; }
    const end = answerAt < 0 ? rows.length : answerAt;
    const live = answerAt < 0;
    const inside = rows.slice(0, end);
    const folds = (r: QuietItem): boolean => r.kind === 'work' || (!live && r.kind === 'text') || (r.kind === 'agents-block' && !r.items.some((x) => x.live));
    const held = inside.filter(folds);
    const works = held.filter(isWork);
    if (works.length === 0) { const [first, ...rest] = rows; out.push(lead && first ? ({ ...first, lead } as QuietItem) : first!, ...rest); return; }
    const w = works.at(-1)!;
    // The app's own clock for the turn, as the answer carries it; else to the end of the last run of steps.
    const answer = answerAt < 0 ? undefined : (rows[answerAt] as Extract<TimelineItem, { kind: 'text' }>).answer;
    const clock = answer?.usage?.durationMs ?? 0;
    const ms = live ? null : clock > 0 ? clock : w.durationMs === null ? null : (w.runStartedAt ?? w.startedAt) + w.durationMs - w.startedAt;
    const counts = works.map((x) => workCounts(x.entries, x.live));
    const fold: TurnFoldItem = {
      kind: 'turn-fold', id: `calm-${works[0]!.id}`, ms, live, lead, rows: held, failures: failedEntries(held),
      steps: counts.reduce((n, c) => n + c.steps, 0), failed: counts.reduce((n, c) => n + c.failed, 0),
    };
    const kept = inside.filter((r) => !folds(r));
    if (live) out.push(...kept, fold);
    else out.push(fold, ...kept, ...rows.slice(end));
  };
  for (const item of items) {
    if (item.kind === 'user' || item.kind === 'synced' || item.kind === 'repaired' || item.kind === 'shell') { flush(false); out.push(item); } else seg.push(item);
  }
  flush(true);
  return out;
}
