import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { turnChecks } from '@idx/protocol/spoken';
import type { QuietItem } from './longChat';
import { sameEntries } from './streamedRows';
import type { Lead, TimelineItem, ToolCall, TurnExpected, WorkEntry, Answer } from './timeline';
import { sentCalls } from './timeline';
import type { Usage } from './usage';
import { str } from './toolSteps';
import { callKey, isFailedCall, workCounts } from './workSummary';

/**
 * ticket 1877: a finished turn is one "Worked for …" line and the answer; a running turn is its words and one live line.
 * Pure: it only regroups the rows the timeline already built. The rows folded away are kept in order inside the fold.
 */
export interface TurnFoldItem {
  kind: 'turn-fold';
  id: string;
  /** null = no time to say (the turn still runs, or nothing was timed). */
  ms: number | null;
  /** The turn still runs (the steps sit beside the live line, or alone when a later part of the same turn holds it). */
  running: boolean;
  /** This fold carries the live line. */
  live: boolean;
  steps: number;
  /** Failed steps nothing later fixed. */
  failed: number;
  /** Only thinking ran: the line says Thought. */
  thoughtOnly: boolean;
  lead?: Lead | undefined;
  /** Everything the fold holds, in order. */
  rows: QuietItem[];
  /** Failed steps and the questions asked: in view while the fold is closed. */
  inView: WorkEntry[];
  /** Calls that returned pictures: the pictures stay in view. */
  pictures: ToolCall[];
  /** ticket 693: the app's own cost and the agent's "Expected: …", from the turn's last work row. */
  costUsd?: number | undefined;
  expected?: TurnExpected | undefined;
  /** ticket 1860 */
  modelNote?: string | undefined;
  /** A finished turn with no prose keeps its footer. */
  footer?: Usage | undefined;
}
export type CalmItem = QuietItem | TurnFoldItem;

export interface CalmOptions {
  /** The chat is working now. */
  working: boolean;
  /** Turns that ended while the reader was further up: drawn as they were while running, so nothing above them moves. */
  held?: ReadonlySet<string> | undefined;
}

type Work = Extract<TimelineItem, { kind: 'work' }>;
type Text = Extract<TimelineItem, { kind: 'text' }>;
const RUNNERS: readonly string[] = CALM_SCREEN.testRunners;
const PACKAGE_MANAGERS: readonly string[] = CALM_SCREEN.packageManagers;
const QUESTION_TOOLS: readonly string[] = ['AskUserQuestion', 'ExitPlanMode'];
/** ticket 1975: a question or plan with no answer yet. Its card says it; the step above the card would only repeat it as raw input. */
export const waitsForAnswer = (call: { name: string; output: string | null }): boolean => QUESTION_TOOLS.includes(call.name) && call.output === null;
const isWork = (i: QuietItem): i is Work => i.kind === 'work';
const leadOf = (i: QuietItem): Lead | undefined => ('lead' in i ? i.lead : undefined);
const without = new WeakMap<object, QuietItem>();
function noLead(i: QuietItem): QuietItem {
  if (leadOf(i) === undefined) return i;
  let out = without.get(i);
  if (!out) { const { lead: _lead, ...rest } = i as Text; out = rest as QuietItem; without.set(i, out); }
  return out;
}
const author = (l: Lead): string => [l.usage?.profileId ?? '', l.model?.id ?? l.model?.name ?? ''].join('|');
/** A row that starts a turn. A message sent while the agent worked (queued, or delivered into the turn) does not end the running turn. */
const isBoundary = (i: QuietItem): boolean => i.kind === 'user' || i.kind === 'synced' || i.kind === 'repaired' || i.kind === 'shell';
const startsNewRun = (i: QuietItem): boolean => isBoundary(i) && !(i.kind === 'user' && (i.queued || i.delivered));

/** Anything that lets a line do more than start one runner (chains, pipes, redirects, quotes, globs): such a line only matches itself. */
const SHELL_SYNTAX = /[;&|<>$`\n\\'"()*?[\]{}]/;
interface TestRun { head: string; flags: string; paths: string[] }
/** A plain test-runner line taken apart, or null when nothing can be said about what it covers. */
function testRun(c: ToolCall): TestRun | null {
  const command = str(c.input, 'command');
  if (!command || SHELL_SYNTAX.test(command) || (c.input as { run_in_background?: unknown } | null)?.run_in_background) return null;
  const words = command.trim().split(/\s+/);
  const at = words.findIndex((w, i) => RUNNERS.includes(w) || (w === 'test' && PACKAGE_MANAGERS.includes(words[i - 1] ?? '')));
  if (at < 0) return null;
  const rest = words.slice(words[at + 1] === 'run' ? at + 2 : at + 1);
  return {
    head: words.slice(0, at + 1).join(' '),
    flags: rest.filter((w) => w.startsWith('-')).join(' '),
    paths: rest.filter((w) => !w.startsWith('-')).map((w) => w.replace(/^\.\//, '').replace(/\/+$/, '')),
  };
}
/** The later run certainly ran everything the earlier one did: same runner and flags, and no paths at all or paths holding each earlier one. */
const covers = (later: TestRun, earlier: TestRun): boolean =>
  later.head === earlier.head && later.flags === earlier.flags
  && (later.paths.length === 0 || (earlier.paths.length > 0 && earlier.paths.every((e) => later.paths.some((l) => e === l || e.startsWith(`${l}/`)))));

/** Calls that failed and that a later run passed (in this turn or a later one): the same step, or a test run that covers it. */
function fixedCalls(items: readonly QuietItem[]): Set<string> {
  const fixed = new Set<string>();
  const passed = new Set<string>();
  const passedRuns: TestRun[] = [];
  const calls = items.flatMap((i) => (i.kind === 'work' ? i.entries.flatMap((e) => (e.kind === 'tool' ? [e.call] : [])) : []));
  for (let k = calls.length - 1; k >= 0; k--) {
    const c = calls[k]!;
    if (c.output === null) continue;
    const run = testRun(c);
    if (!c.isError) { passed.add(callKey(c)); if (run) passedRuns.push(run); }
    else if (passed.has(callKey(c)) || (run && passedRuns.some((later) => covers(later, run)))) fixed.add(c.id);
  }
  return fixed;
}

/** ticket 1918: a failed check the reply's result block names: the work line does not count it a second time. */
function namedByBlock(call: { input: unknown }, answer: Answer | undefined): boolean {
  const named = new Set(answer?.checks?.checks.filter((c) => !c.ok).flatMap((c) => c.id.split('+')) ?? []);
  const command = (call.input as { command?: unknown } | null | undefined)?.command;
  if (named.size === 0 || typeof command !== 'string') return false;
  const failed = turnChecks([{ command, result: { failed: true } }]).checks.flatMap((c) => c.id.split('+'));
  return failed.length > 0 && failed.every((id) => named.has(id));
}

/** ticket 1901: a finished turn that reads the same is the same object, so its line is not drawn again while a later reply streams. */
const foldCache = new WeakMap<QuietItem, TurnFoldItem>();
const LISTS = ['rows', 'inView', 'pictures'] as const satisfies readonly (keyof TurnFoldItem)[];
function settledFold(made: TurnFoldItem): TurnFoldItem {
  const first = made.rows[0];
  if (!first) return made;
  const hit = foldCache.get(first);
  const { rows: _r, inView: _v, pictures: _p, ...plain } = made;
  if (hit && Object.keys(hit).length === Object.keys(made).length && (Object.keys(plain) as (keyof typeof plain)[]).every((k) => hit[k] === made[k]) && LISTS.every((k) => sameEntries(hit[k], made[k]))) return hit;
  foldCache.set(first, made);
  return made;
}

export function calmTurns(items: readonly QuietItem[], { working, held }: CalmOptions): CalmItem[] {
  const out: CalmItem[] = [];
  const fixed = fixedCalls(items);
  const runFrom = working ? items.findLastIndex(startsNewRun) : items.length;
  let lastAuthor: string | null = null;
  let seg: QuietItem[] = [];
  let segFrom = 0;
  /** The fold that will carry the live line: the newest of the running turn. */
  let liveAt = -1;

  const flush = (): void => {
    if (seg.length === 0) return;
    const inRun = working && segFrom > runFrom;
    const raw = seg.map(leadOf).find((l) => l !== undefined);
    // The agent, model and account are said only when they change (and "Continued on its own" / a restart always).
    let lead: Lead | undefined;
    if (raw) {
      const a = author(raw);
      const known = a !== '|';
      if (raw.self || raw.restart || (lastAuthor !== null && known && a !== lastAuthor)) lead = raw;
      if (known) lastAuthor = a;
    }
    const rows = seg.map(noLead);
    seg = [];
    const answerAt = rows.findLastIndex((r) => r.kind === 'text' && r.answer !== undefined);
    const running = inRun && answerAt < 0;
    const end = answerAt < 0 ? rows.length : answerAt;
    const inside = rows.slice(0, end);
    // Files a tool sent that no text introduces stay where they are, so their row does not fold.
    const sendsFiles = (r: QuietItem): boolean => isWork(r) && !r.sentBelow && sentCalls(r.entries).length > 0;
    const candidate = (r: QuietItem): boolean => (r.kind === 'work' && !sendsFiles(r)) || (r.kind === 'agents-block' && !r.items.some((x) => x.live));
    const works = inside.filter(candidate).filter(isWork).filter((w) => w.entries.length > 0 || (running && w.live));
    const asLead = (): void => { const [first, ...rest] = rows; if (first) out.push(lead ? ({ ...first, lead } as QuietItem) : first, ...rest); };
    if (works.length === 0) { asLead(); return; }
    const id = `calm-${works[0]!.id}`;
    // Drawn as while running: the words stay in the flow and only the steps sit behind the line.
    const inPlace = running || (held?.has(id) ?? false);
    // With no answer, the last words are all there is to read: they stay.
    const folds = (r: QuietItem): boolean => candidate(r) || (!inPlace && answerAt >= 0 && r.kind === 'text' && !r.answerPart);
    const rowsHeld = inside.filter(folds);
    const entries = rowsHeld.filter(isWork).flatMap((w) => w.entries);
    const calls = entries.flatMap((e) => (e.kind === 'tool' ? [e.call] : []));
    const last = works.at(-1)!;
    const answer = answerAt < 0 ? undefined : (rows[answerAt] as Text).answer;
    // The app's own clock for the turn, as the answer carries it; else to the end of the last run of steps.
    const clock = answer?.usage?.durationMs || last.usage?.durationMs || 0;
    const ms = running ? null : clock > 0 ? clock : last.durationMs === null ? null : (last.runStartedAt ?? last.startedAt) + last.durationMs - last.startedAt;
    const inView = entries.filter((e) => e.kind === 'tool' && ((QUESTION_TOOLS.includes(e.call.name) && !waitsForAnswer(e.call)) || (isFailedCall(e.call, running) && !fixed.has(e.call.id) && !namedByBlock(e.call, answer))));
    const failed = calls.filter((c) => isFailedCall(c, running) && !fixed.has(c.id) && !namedByBlock(c, answer)).length;
    const costly = works.findLast((w) => w.turnEnd);
    const footer = works.findLast((w) => w.footer)?.usage;
    const made: TurnFoldItem = {
      kind: 'turn-fold', id, ms, running, live: false, lead, rows: rowsHeld, inView, failed,
      pictures: calls.filter((c) => (c.images?.length ?? 0) > 0),
      steps: workCounts(entries, running).steps,
      thoughtOnly: entries.length > 0 && entries.every((e) => e.kind === 'thinking'),
      ...(costly?.usage?.costUsd ? { costUsd: costly.usage.costUsd } : {}),
      ...(works.findLast((w) => w.expected)?.expected ? { expected: works.findLast((w) => w.expected)!.expected } : {}),
      ...(!running && footer ? { footer } : {}),
      ...(works.findLast((w) => w.modelNote)?.modelNote ? { modelNote: works.findLast((w) => w.modelNote)!.modelNote } : {}),
    };
    // The running fold may be given the live line below, so it is always its own object.
    const fold = running ? made : settledFold(made);
    const kept = inside.filter((r) => !folds(r));
    if (running) liveAt = out.length + kept.length;
    if (inPlace) out.push(...kept, fold, ...rows.slice(end));
    else out.push(fold, ...kept, ...rows.slice(end));
  };

  items.forEach((item, i) => {
    if (isBoundary(item)) { flush(); out.push(item); return; }
    // ticket 1917: a turn the agent starts on its own has no prompt, only its lead: an answer already given is its own turn, never folded.
    if (leadOf(item) !== undefined && seg.some((r) => r.kind === 'text' && r.answer !== undefined)) flush();
    if (seg.length === 0) segFrom = i;
    seg.push(item);
  });
  flush();
  // The live line sits at the foot of the turn: a fold above a message that was delivered into the turn does not carry it.
  const live = out[liveAt];
  if (live?.kind === 'turn-fold' && !out.slice(liveAt + 1).some((r) => r.kind !== 'turn-fold' && isBoundary(r) && !(r.kind === 'user' && r.queued))) live.live = true;
  return out;
}

/** The rows a turn line stands for (the row itself, or what it folds): for search jumps and the new-since line. */
export const calmRows = (item: CalmItem): readonly QuietItem[] => (item.kind === 'turn-fold' ? item.rows : [item]);
