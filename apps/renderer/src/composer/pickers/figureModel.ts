import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';

/**
 * ticket 1707: the three figures of the folder row above the message box: context used, what is left of the plan window (and when it
 * resets), and the week. Pure, from data the app already holds. A figure the harness did not report is named and dimmed, never 0.
 */
const F = COMPOSER_PICKERS.figures;

export type FigureId = 'context' | 'plan' | 'week';
export type FigureTone = 'calm' | 'near' | 'reached' | 'unknown';
export interface Figure {
  id: FigureId;
  /** false = not reported (drawn dimmed, with the reason). */
  known: boolean;
  /** The wide text ("92% left · 2h 10m"). */
  text: string;
  /** The text once the row is narrow (the words drop; the hover still says them). */
  short: string;
  /** What the hover and the screen reader say. */
  hover: string;
  /** The figure on its row of the small card (narrow meter). */
  card: string;
  tone: FigureTone;
  /** The share used, 0 to 100, for a ring or bar; undefined when not reported. */
  used?: number | undefined;
}

export interface FigureInput {
  /** The harness name, for "not reported by <CLI>". */
  cliName: string;
  /** Context used in percent; null when there is no reading. */
  contextPct: number | null;
  /** The harness reports context at all. */
  contextReports: boolean;
  /** The chat has started (a new chat holds nothing in its context yet). */
  started: boolean;
  /** What is left of the plan window that binds first; undefined when not reported. */
  plan: { left: number; resetIn: string | undefined; resetDate: string | undefined; windowShort: string; windowId: string | undefined; low: boolean; reached: boolean } | undefined;
  /** The chat's own limit notice says the account is at its limit. */
  reached: boolean;
  /** The reset of a reached limit, in words ("3h"). */
  reachedReset?: string | undefined;
  /** The harness refused this account (its own words); the plan figure says Not usable, never "100% left". */
  refused?: { short: string; hover: string } | undefined;
  /** The account is billed per token (no plan window, no week). */
  perToken: boolean;
  /** The week window: share used and time left; undefined when not reported. */
  week: { id: string; short: string; left: number; resetIn: string | undefined; resetDate: string | undefined } | undefined;
}

export function stripFigures(i: FigureInput): Figure[] {
  const out: Figure[] = [];
  // Context: a reading, else a new chat (nothing in it yet), else why there is none.
  const ctxNear = (pct: number): FigureTone => (pct >= 90 ? 'reached' : pct >= 75 ? 'near' : 'calm');
  if (i.contextPct !== null) {
    const pct = Math.round(Math.min(100, Math.max(0, i.contextPct)));
    out.push({ id: 'context', known: true, text: F.context(pct), short: F.contextShort(pct), hover: F.contextHover(pct), card: F.contextShort(pct), tone: ctxNear(pct), used: pct });
  } else if (!i.contextReports) {
    const t = F.notReported(F.what.context, i.cliName);
    out.push({ id: 'context', known: false, text: t, short: F.what.context, hover: t, card: t, tone: 'unknown' });
  } else if (!i.started) {
    out.push({ id: 'context', known: true, text: F.context(0), short: F.contextShort(0), hover: F.contextHover(0), card: F.contextShort(0), tone: 'calm', used: 0 });
  } else {
    const t = F.notReadYet(F.what.context);
    out.push({ id: 'context', known: false, text: t, short: F.what.context, hover: t, card: t, tone: 'unknown' });
  }
  // Plan: what is left and the reset; a reached limit says so; per-token billing has no plan window.
  if (i.refused) {
    const r = i.refused;
    out.push({ id: 'plan', known: true, text: r.short, short: r.short, hover: r.hover, card: r.short, tone: 'reached' });
  } else if (i.reached) {
    const t = F.planReached(i.reachedReset ?? i.plan?.resetIn);
    out.push({ id: 'plan', known: true, text: t, short: t, hover: t, card: t, tone: 'reached', used: 100 });
  } else if (i.plan) {
    const p = i.plan;
    out.push({ id: 'plan', known: true, text: F.plan(p.windowShort, p.left, p.resetDate), short: F.planShort(p.windowShort, p.left), hover: F.planHover(p.windowShort, p.left, p.resetIn, p.resetDate), card: F.plan(p.windowShort, p.left, p.resetDate),
      tone: p.reached ? 'reached' : p.low ? 'near' : 'calm', used: 100 - p.left });
  } else if (i.perToken) {
    out.push({ id: 'plan', known: true, text: F.billedPerToken, short: F.billedPerToken, hover: F.billedPerToken, card: F.billedPerToken, tone: 'calm' });
  } else {
    const t = F.notReported(F.what.plan, i.cliName);
    out.push({ id: 'plan', known: false, text: t, short: F.what.plan, hover: t, card: t, tone: 'unknown' });
  }
  // Week: share used and the days left; none for per-token billing.
  // ticket 1754: the plan figure already IS the week when its tightest window is the weekly one: never the same window twice.
  if (i.week && !(i.plan && !i.reached && !i.refused && i.plan.windowId === i.week.id)) {
    const w = i.week;
    const used = 100 - w.left;
    out.push({ id: 'week', known: true, text: F.week(w.short, w.left, w.resetDate), short: F.weekShort(w.short, w.left), hover: F.weekHover(w.short, w.left, w.resetIn, w.resetDate), card: F.week(w.short, w.left, w.resetDate),
      tone: used >= 100 ? 'reached' : used >= 80 ? 'near' : 'calm', used });
  } else if (!i.week && !i.perToken) {
    const t = F.notReported(F.what.week, i.cliName);
    out.push({ id: 'week', known: false, text: t, short: F.what.week, hover: t, card: t, tone: 'unknown' });
  }
  return out;
}

/** The one figure the narrow meter shows: the plan when reported, else the context, else the first. */
export const meterFigure = (list: readonly Figure[]): Figure | undefined =>
  list.find((f) => f.id === 'plan' && f.known) ?? list.find((f) => f.id === 'context' && f.known) ?? list[0];
