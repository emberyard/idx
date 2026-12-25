import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { limitUsed } from '@idx/protocol/limit-view';
import { UNITS } from '#config';
import type { Profile } from '../host/rpc';
import { limitColumns, tightestWindow } from '../usage/barModel';
import type { StripAccount, StripWindow } from '../usage/stripModel';
import { CREDIT_ROLES } from '../usage/stripModel';
import { limitCards, windowBar, type LimitCard } from './limitsModel';

/*
 * ticket 1602: the Limits tab as ONE table. Pure: rows from the accounts the footer meter reads (`stripAccounts`), so the two never disagree.
 * Unknown stays unknown: an account the agent told nothing about is "Not reported", never 0.
 */

const L = ACTIVITY_TABS.limits;
export type StateWord = 'low' | 'use' | 'failed' | 'notReported' | 'ok' | 'reached' | 'metered';

export interface LimitsRow {
  id: string;
  label: string;
  /** The plan as the agent reports it ("Max"), or null. */
  plan: string | null;
  agent: string;
  /** Lower is higher: the order inside an agent. */
  planRank: number;
  kind: LimitCard['kind'] | 'unread';
  /** The window this row's bar shows (the tightest), and the rest as small bars. */
  main: StripWindow | null;
  others: StripWindow[];
  state: StateWord;
  /** Nothing used in the headline window this week (a reading of 0): folded into one line. */
  unused: boolean;
  failure: string | undefined;
}

/** Plan name to a rank (0 = the highest tier). A plan no pattern knows sits after the known ones; none sits last. */
export function planRankOf(plan: string | null | undefined): number {
  if (!plan) return L.planRank.length + 1;
  const i = L.planRank.findIndex((re) => re.test(plan));
  return i < 0 ? L.planRank.length : i;
}

/** How the row's state reads: Running low (the bar's own low rule), Use before it resets (much of the week left unused and the reset near), else OK. */
export function stateOf(main: StripWindow | null, now: number): StateWord {
  if (!main) return 'notReported';
  const bar = windowBar(main);
  if (bar.state === 'reached') return 'reached';
  if (bar.state === 'near') return 'low';
  if (bar.state === 'unknown') return 'notReported';
  // Only the week is worth using up: a 5-hour window always resets soon, and a month is not a week.
  if (main.role === 'weekly' && main.id !== 'monthly' && main.resetsAt !== undefined && main.resetsAt > now && main.resetsAt - now <= L.useBeforeHours * UNITS.minutesPerHour * UNITS.minuteMs && (limitUsed(main.percent) ?? 100) < L.useBeforeUsed) return 'use';
  return 'ok';
}

export function limitsRows(accounts: readonly StripAccount[], profiles: readonly Profile[], plans: Readonly<Record<string, string | undefined>>, now: number): { rows: LimitsRow[]; noLimit: StripAccount[] } {
  const { cards, noLimit, unread } = limitCards(accounts, profiles);
  const rows: LimitsRow[] = [];
  for (const c of cards) {
    const a = c.account;
    const plan = plans[a.id] ?? null;
    const main = c.kind === 'plan' ? tightestWindow(a) ?? null : null;
    const others = c.kind === 'plan' ? a.windows.filter((w) => w !== main && !CREDIT_ROLES.has(w.role) && (w.percent !== undefined || w.reached)) : [];
    const tight: StateWord = c.kind === 'failed' ? 'failed' : c.kind === 'metered' ? 'metered' : stateOf(main, now);
    // "Use before it resets" is about the week, whichever window is the tightest.
    const week = c.kind === 'plan' ? limitColumns(a).weekly : null;
    const state: StateWord = tight === 'ok' || tight === 'use' ? (stateOf(week, now) === 'use' ? 'use' : 'ok') : tight;
    const unused = c.kind === 'plan' && main !== null && state === 'ok' && limitUsed(main.percent) === 0 && others.every((w) => (limitUsed(w.percent) ?? 0) === 0);
    rows.push({ id: a.id, label: a.label, plan, agent: a.cli, planRank: planRankOf(plan), kind: c.kind, main, others, state, unused, failure: c.failure });
  }
  for (const a of unread) rows.push({ id: a.id, label: a.label, plan: plans[a.id] ?? null, agent: a.cli, planRank: planRankOf(plans[a.id]), kind: 'unread', main: null, others: [], state: 'notReported', unused: false, failure: undefined });
  return { rows, noLimit };
}

export interface AgentGroup { agent: string; rows: LimitsRow[] }

/** Rows grouped by agent: the agent with the highest plan first, then by name; inside, higher plans first, then the fuller window, then the name. */
export function groupByAgent(rows: readonly LimitsRow[]): AgentGroup[] {
  const by = new Map<string, LimitsRow[]>();
  for (const r of rows) (by.get(r.agent) ?? by.set(r.agent, []).get(r.agent)!).push(r);
  const used = (r: LimitsRow): number => (r.main ? limitUsed(r.main.percent) ?? (r.main.reached ? 100 : -1) : -1);
  const groups = [...by.entries()].map(([agent, list]): AgentGroup => ({ agent, rows: [...list].sort((a, b) => a.planRank - b.planRank || used(b) - used(a) || a.label.localeCompare(b.label)) }));
  return groups.sort((a, b) => a.rows[0]!.planRank - b.rows[0]!.planRank || a.agent.localeCompare(b.agent));
}

/** ticket 2006: a row with nothing to say: unused this week, or (beside accounts that do report) no figure at all. */
export const isQuietRow = (r: LimitsRow, anyFigure: boolean): boolean => r.unused || (anyFigure && r.state === 'notReported');
export const hasFigure = (rows: readonly LimitsRow[]): boolean => rows.some((r) => r.state !== 'notReported');

/** The rows on screen: with `showAll` false the quiet accounts are left out (they become one line); the count says how many. */
export function visibleRows(rows: readonly LimitsRow[], showAll: boolean): { rows: LimitsRow[]; folded: number } {
  if (showAll) return { rows: [...rows], folded: 0 };
  const any = hasFigure(rows);
  const keep = rows.filter((r) => !isQuietRow(r, any));
  return { rows: keep, folded: rows.length - keep.length };
}
