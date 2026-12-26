import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { chatOutputs } from '../info/outputs';
import { runsFromRows } from '@idx/protocol/check-runs';
import { turnChecks } from '@idx/protocol/spoken';
import { testFailureOf, type TestFailure } from '@idx/protocol/tool-failure';
import { AGENT_ACTIVITY, APPROVALS, STEP_ROWS, CHAT_LINKS, CLI_MARKUP, COMPACT_ROW, EMPTY_REPLIES, UNACTED_TURN, INTERRUPT, PROVENANCE, RESTART_RESUME, THINKING_SWITCH, LIMIT_CONTINUE_COPY, MODELS, TRANSCRIPT_REPAIR } from '#config';
import { FINDINGS } from '@idx/protocol/config-findings';
import { quietGoal } from '@idx/protocol/config-goal';
import { type Finding, readFindings } from './findings';
import { type Shown, shownKey, shownOf } from '../details/shownItems';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import { isRunningWork } from './runningWork';
import { formatTokens } from '../lib/format';
import { isHookBlockNotice, sameBlock } from './hookBlock';
import { isGroupableEnd } from './taskEnds';
import { classifyUserText } from '@idx/protocol/cli-markup';
import { overExpectation, parseExpectation, withCorrectedCosts } from '@idx/protocol/measured';
import type { Usage } from './usage';
import { turnMovedText } from '../composer/modelSeen';
import { summariseTurn, summaryDue, type TurnSummary } from './turnSummary';
import type { EndOfTurnLimits } from '#config';
import type { Message, Part } from '../host/rpc';
import { repairAfterWords, repairReplays } from './replayRepair';
import { grownWords, onlyChange, type Words } from './messageFacts';

export type TurnChecks = ReturnType<typeof turnChecks> & { /** ticket 2047: what the failed test run said about itself, when it did. */ failedTests?: TestFailure };
export interface ChangedFile { path: string; add: number; del: number; found?: boolean | undefined; shared?: boolean | undefined }
/**
 * One tool step. `startedAt`/`endedAt` come from message timestamps (ticket 64): a call starts when its assistant message
 * arrived or the previous result in the turn landed, whichever is later, and ends when its result lands.
 */
export interface ToolCall {
  id: string; name: string; input: unknown; output: string | null; isError: boolean;
  startedAt?: number | undefined; endedAt?: number | undefined;
  /** ticket 271: pictures the tool returned, saved as files. */
  images?: Array<{ path: string; mime: string }> | undefined;
  /** ticket 357: the output so far of a call that has not finished (a `!` command running); `output` stays null until it ends. */
  partial?: string | undefined;
  /** ticket 1886: the result's kept fields (see `KEPT_RESULTS` in the Claude adapter). */
  data?: unknown;
}
/** The SendUserFile calls of a work row that finished (a failed or still running call sent nothing yet). */
export function sentCalls(entries: readonly WorkEntry[]): ToolCall[] {
  return entries.flatMap((e) => (e.kind === 'tool' && e.call.name === CHAT_LINKS.sendFileTool && e.call.output !== null && !e.call.isError ? [e.call] : []));
}

export type WorkEntry = { kind: 'tool'; call: ToolCall } | { kind: 'thinking'; text: string } | { kind: 'note'; text: string };
export type TaskPart = Extract<Part, { type: 'task' }>;
export type NoticePart = Extract<Part, { type: 'notice' }>;
export type ShellPart = Extract<Part, { type: 'shell' }>;
export type TimelineItem =
  /** `queued` (ticket 63): sent mid-turn, not yet delivered to Claude; always shown last, editable / cancellable. */
  | { kind: 'user'; id: string; text: string; images: string[]; queued?: true; /** ticket 199: how it was sent, and who holds it until the agent reads it. */ queuedAs?: 'next' | 'now'; heldBy?: 'cli' | 'host'; /** ticket 505: Grok: queued messages ahead of this one. */ queuePosition?: number; /** ticket 148: a name per image ("Screenshot 2"). */ imageNames?: string[]; /** ticket 739: sent while the agent worked and now received by it. */ delivered?: true; /** ticket 823: typed on the paired phone. */ via?: 'phone'; /** ticket 1878: never read; waits here for the person. */ paused?: { reason: string; resumeAt?: number | undefined }; /** A picture stayed on the message and was not sent. Stays under the bubble. */ note?: string; noteTone?: 'info' | 'warning' | 'error'; /** The pictures on this message were not sent. */ held?: true; /** ticket 1166: line comments this message carries (the text is what the agent got; the bubble shows the rows). */ reviewComments?: { id: string; path: string; line: number; endLine: number; text: string }[]; /** ticket 1166: the note put in front of this message after a revert (shown as a muted line above it). */ agentNote?: string }
  /** ticket 63: "Updated from terminal": the turns after it were read back from a terminal session. */
  | { kind: 'synced'; id: string; count: number; note?: string | undefined; fork?: boolean | undefined; branchable?: boolean | undefined; /** ticket 650: turns the chat's own CLI ran on its own (a timer or background job woke it). */ self?: true; /** ticket 1703: the turns answer the note sent after an app restart. */ restart?: true }
  /** Rows a CLI replay repeated are left out of the view (`hidden`), or shown as stored (`raw`); the divider offers the other view. */
  | { kind: 'repaired'; id: string; hidden: number; raw: boolean }
  | { kind: 'work'; id: string; lead?: Lead; /** ticket 505: the turn's changed-file count, said once on this row. */ fileCount?: number; /** Message id for Open diff, when the host kept snapshots. The files card is not drawn again. */ diffMessageId?: string; durationMs: number | null; startedAt: number; /** ticket 661: a reply split by the agent's sentences: when this run of steps began (`durationMs` is then the run's own). */ runStartedAt?: number; entries: WorkEntry[]; live: boolean; usage?: Usage; /** ticket 380: the reply's sent files show under its answer text, not under this row. */ sentBelow?: true; /** ticket 187: a finished turn with no prose answer (tool-only, error, thought only): its footer sits under this row. */ footer?: true; sameModel?: true; /** ticket 693: the last row of a finished turn whose CLI reported a cost: the row shows it (metered accounts only). */ turnEnd?: true; /** ticket 693: the agent's own "Expected: …" for this reply against the app's clock for the whole turn. */ expected?: TurnExpected; /** ticket 1860: this turn's alias answered as a newer model: one quiet line. */ modelNote?: string }
  /** ticket 661: `interim`: what the agent said between its steps (always in the flow, never the turn's answer). */
  | { kind: 'text'; id: string; lead?: Lead; text: string; streaming: boolean; answer?: Answer; interim?: true; /** ticket 380: the files Claude sent this turn (SendUserFile), shown under this text, the last of the turn. */ sent?: ToolCall[]; /** ticket 1917: part of the answer, though not its last words: never folded. */ answerPart?: true }
  | { kind: 'files'; id: string; messageId: string; files: ChangedFile[]; diff: boolean; source?: 'cli' | 'snapshot'; /** ticket 1940: the answer's result block shows these files, so the row draws nothing. */ inAnswer?: true; /** ticket 1953: a turn that ended with no answer: its steps, so the block still lists what it made. `messageId` is '' when it changed nothing. */ steps?: readonly TimelineItem[] }
  /** ticket 402: the end-of-turn card, last of a finished turn that left something to say and passed the thresholds (only when `buildTimeline` is given them). */
  | { kind: 'summary'; id: string; summary: TurnSummary }
  /** ticket 1888: a code review's findings, outside the steps fold. */
  | { kind: 'findings'; id: string; findings: Finding[] }
  /** ticket 1948: a file or page the agent wants seen, with its Open button; outside the steps fold. */
  | { kind: 'shown'; id: string; shown: Shown }
  /** ticket 62: a subagent (Agent tool call) with its live task state and its own nested steps. */
  | { kind: 'agent'; id: string; call: ToolCall; task: TaskPart | null; steps: WorkEntry[]; live: boolean; /** The background helper's finished reply, folded into its own row (never a second row in the thread). */ reply?: NoticePart | undefined }
  /** ticket 62: a quiet system row (background task finished, compaction, hook, limit, info). */
  /** ticket 357: a command the user ran with `!`. `call` is the same run shaped as a Bash step, so Details and its output viewer read it unchanged. */
  | { kind: 'shell'; id: string; part: ShellPart; call: ToolCall }
  | { kind: 'notice'; id: string; part: NoticePart; /** ticket 146: consecutive hook lines folded into this one row. */ group?: NoticePart[]; /** ticket 313: identical consecutive hook-block notices folded into this one (how many). */ repeat?: number };

/** ticket 693: what the agent said it expected (its words) and the turn's time on the app's clock. */
export interface TurnExpected { label: string; actualMs: number; over: boolean; /** ticket 739: the turn still runs; there is no measured time to set against it yet. */ live?: true }

/** ticket 823: the first agent row of a turn names who wrote it: the usage of the turn (its model), and `self` when no prompt began the turn. */
export interface Lead {
  usage?: Usage; self?: true; /** ticket 1703: the turn answers the restart note (label "App restarted · resumed this chat"). */ restart?: true;
  /**
   * ticket 1380: the model that wrote this turn, from its own record (usage, else its Worked row), or derived from the chat's
   * "Model changed to …" lines for an older turn with no record (`derived`). `id` is a model id; `name` is a display name read from
   * an older notice. Absent = not known: the label then names no model (never the chat's current one).
   */
  model?: ReplyModel;
  /** ticket 1380: the turn is still running (no record yet): only this turn may show the chat's current model. */
  live?: true;
}
export interface ReplyModel { id?: string; name?: string; derived?: true }
interface Switch { to: ReplyModel; from?: ReplyModel }

/** Set on the last prose of a finished turn: the whole answer as markdown and the prompt it answers. */
/** ticket 187: `usage` on every finished answer (with or without a work row): its footer is always visible. `sameModel`: the previous footer named the same model, so this one leaves the name out. */
export interface Answer { markdown: string; promptId: string | null; usage?: Usage; sameModel?: true; /** ticket 230: the turn's "Worked for 2m 8s" row already says the time, so the footer leaves it out */ timeShown?: true; /** ticket 1860: the same line for a reply with no work row. */ modelNote?: string; /** ticket 1798: this reply's changed files, shown in the answer's result block. */ changed?: { messageId: string; files: ChangedFile[]; diff: boolean }; /** ticket 1918: how the turn's checks ended, by the same rules as the Mac. */ checks?: TurnChecks; /** ticket 1949: the turn's steps and helpers, so its result block lists what it made and nothing leaves an older reply. */ steps?: readonly TimelineItem[] }
interface Turn { startedAt: number; promptId: string | null; parts: { part: Part; messageId: string; ts: number }[] }
/** ticket 62: what the turn needs besides its own messages: subagent steps by Agent call, and task state by tool call. */
interface Side { children: ReadonlyMap<string, readonly Message[]>; tasks: ReadonlyMap<string, TaskPart> }
/** An empty thinking block (the API omitted its summary) is no work at all: it shows nothing (ticket 63). */
const isWork = (p: Part) => p.type === 'tool_use' || p.type === 'tool_result' || (p.type === 'thinking' && p.text.trim() !== '');
const stringify = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const isPrompt = (m: Message) => m.role === 'user' && !m.parts.some((p) => p.type === 'tool_result');
/** Task and context rows carry state, not transcript content. */
const isMeta = (m: Message) => m.parts.length > 0 && m.parts.every((p) => p.type === 'task' || p.type === 'context');
/** A turn summary (worked / usage / files changed) closes its turn: what follows without a prompt is a new turn. */
/** ticket 1495: a typed prompt (not a slash command) whose turn holds no reply or step yet. */
const unanswered = (g: Group): boolean => g.prompt !== null && !promptText(g.prompt).startsWith('/') && !g.msgs.some((m) => m.role === 'assistant' || m.role === 'tool');
const promptText = (m: Message): string => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('').trim();
const closesTurn = (m: Message) => m.role === 'system' && m.parts.some((p) => p.type === 'worked' || p.type === 'usage' || p.type === 'files_changed');
const isAgentCall = (p: Part, side: Side) => p.type === 'tool_use'
  && ((AGENT_ACTIVITY.subagentTools as readonly string[]).includes(p.name) || side.tasks.get(p.id)?.taskType === 'local_agent');
/** A limit row that only says usage is available again clears the banner; it is not worth a row. */
/**
 * A limit row that only says usage is available again clears the banner; it is not worth a row. ticket 222: a limit WARNING
 * ("Approaching your weekly limit") lives above the composer only (UsageWarning), never also inline; a reached limit stays inline.
 */
const shownNotice = (p: NoticePart) => !(p.kind === 'limit' && (p.limitStatus === 'allowed' || p.limitStatus === 'allowed_warning'))
  // Bypass never asks: an older "Allowed by Bypass" line for a routine command (no risky kind in it) is not shown.
  && !(p.approval !== undefined && p.bypassRan === undefined && p.title === APPROVALS.copy.bypassAllowed)
  // ticket 1328: after a limit the host adds "Waiting for you." under the Stopped line. The header pill and the banner already say it, so it is not a row.
  && !(p.kind === 'info' && p.title === LIMIT_CONTINUE_COPY.waitingForYou)
  // ticket 1888: only a goal met or dropped is a row.
  && !quietGoal(p);

/**
 * Tool / thinking / note entries from a run of parts (a turn's work, or a subagent's steps). ticket 64: each call's
 * `startedAt` is when its message arrived or the previous result landed (whichever is later), `endedAt` its result.
 */
function workEntries(parts: readonly { part: Part; ts?: number }[], skip: (p: Part) => boolean = () => false): WorkEntry[] {
  const entries: WorkEntry[] = [];
  const calls = new Map<string, ToolCall>();
  let lastResultAt = 0;
  for (const { part, ts } of parts) {
    if (part.type === 'tool_use') {
      if (skip(part)) continue;
      const call: ToolCall = { id: part.id, name: part.name, input: part.input, output: null, isError: false, ...(ts !== undefined ? { startedAt: Math.max(ts, lastResultAt) } : {}) };
      calls.set(part.id, call);
      entries.push({ kind: 'tool', call });
    } else if (part.type === 'tool_result') {
      const c = calls.get(part.id);
      // ticket 1656: the output so far of a command that is still running: kept as `partial`, the step stays open.
      if (part.streaming === true) { if (c && c.output === null) c.partial = part.output; continue; }
      if (c) { c.output = stringify(part.output); c.isError = part.isError; if (part.data !== undefined) c.data = part.data; if (part.images !== undefined && part.images.length > 0) c.images = part.images; if (ts !== undefined) c.endedAt = ts; }
      if (ts !== undefined) lastResultAt = Math.max(lastResultAt, ts);
    } else if (part.type === 'thinking') {
      if (!part.text.trim()) continue;
      // ticket 222: thoughts with no step between them are ONE row (a model that thinks in several blocks is one thought).
      const prev = entries.at(-1);
      if (prev?.kind === 'thinking') entries[entries.length - 1] = { kind: 'thinking', text: `${prev.text.trimEnd()}\n\n${part.text.trimStart()}` };
      else entries.push({ kind: 'thinking', text: part.text });
    }
    else if (part.type === 'text' && part.text.trim()) entries.push({ kind: 'note', text: part.text });
  }
  return entries;
}

/** Ticket 1605: the CLI's "can't use thinking from another organization" after an account switch: a quiet info line, the CLI's own words in the detail. */
const switchCache = new WeakMap<NoticePart, NoticePart>();
function quietSwitch(part: NoticePart): NoticePart {
  const raw = `${part.title}\n${part.detail ?? ''}`;
  if (!THINKING_SWITCH.patterns.some((re) => re.test(raw))) return part;
  let out = switchCache.get(part);
  if (!out) { out = { ...part, kind: 'info', tone: 'info', title: THINKING_SWITCH.title, detail: raw.trim() }; switchCache.set(part, out); }
  return out;
}

/**
 * ticket 1917: a to-do list, a saved memory or a file sent after the report is bookkeeping, not a step the answer comes after: it moves
 * ahead of the words around it, so they stay the turn's answer. `from` = the first part that is not a leading notice.
 */
function bookkeepingFirst(parts: Turn['parts'], from: number): Turn['parts'] {
  const B = CALM_SCREEN.answer;
  const book = new Set(parts.flatMap(({ part: p }) => (p.type === 'tool_use' && (B.bookkeepingTools.includes(p.name)
    || B.memoryPath.test(String((p.input as { file_path?: unknown } | null)?.file_path ?? ''))) ? [p.id] : [])));
  if (book.size === 0) return parts;
  const isBook = ({ part: p }: Turn['parts'][number]) => ((p.type === 'tool_use' || p.type === 'tool_result') && book.has(p.id)) || (p.type === 'thinking' && p.text.trim() !== '');
  const start = Math.max(from, parts.findLastIndex((x) => isWork(x.part) && !isBook(x)) + 1);
  const tail = parts.slice(start);
  if (!tail.some((x) => x.part.type === 'tool_use' && book.has(x.part.id))) return parts;
  return [...parts.slice(0, start), ...tail.filter(isBook), ...tail.filter((x) => !isBook(x))];
}

function foldTurn(turn: Turn, live: boolean, side: Side, working: boolean, summaryLimits?: EndOfTurnLimits): TimelineItem[] {
  let { parts } = turn;
  // Notices before anything else (a background task finished, then Claude went on by itself) lead the turn.
  let lead = 0;
  while (lead < parts.length && ['notice', 'task', 'context'].includes(parts[lead]!.part.type)) lead += 1;
  if (!live) parts = bookkeepingFirst(parts, lead);
  let lastWork = -1;
  parts.forEach((p, i) => { if (isWork(p.part)) lastWork = i; });
  const items: TimelineItem[] = [];
  const notice = ({ part, messageId }: { part: Part; messageId: string }) => {
    if (part.type === 'notice' && shownNotice(part)) items.push({ kind: 'notice', id: `${messageId}-notice`, part: quietSwitch(part) });
  };
  parts.slice(0, lead).forEach(notice);
  /** The prose that answers the turn: what the agent wrote after its last step (Copy answer, the footer, sent files). */
  const finals: Extract<TimelineItem, { kind: 'text' }>[] = [];
  const turnEntries: WorkEntry[] = [];
  const worked = parts.find((p) => p.part.type === 'worked')?.part;
  const workedMs = worked?.type === 'worked' ? worked.durationMs : null;
  let multi = false;
  if (lastWork >= 0 || live) {
    const workParts = parts.slice(0, lastWork + 1);
    const listed = (id: string) => { const t = side.tasks.get(id); return t !== undefined && isRunningWork(t, working); };
    // ticket 1888: a review's findings are read, not folded away with the steps. A later report with outcomes replaces the turn's earlier ones.
    const refused = new Set(workParts.flatMap(({ part: p }) => (p.type === 'tool_result' && p.isError ? [p.id] : [])));
    const reports = workParts.flatMap(({ part: p }) => {
      const findings = p.type === 'tool_use' && p.name === FINDINGS.tool && !refused.has(p.id) ? readFindings(p.input) : null;
      return p.type === 'tool_use' && findings ? [{ id: p.id, findings }] : [];
    });
    const followedUp = reports.findLastIndex((r) => r.findings.some((f) => f.outcome !== undefined));
    const shownReports = new Map(reports.slice(Math.max(0, followedUp)).map((r) => [r.id, r.findings]));
    const reportIds = new Set(reports.map((r) => r.id));
    const entries = workEntries(workParts, (p) => isAgentCall(p, side) || (p.type === 'tool_use' && (listed(p.id) || reportIds.has(p.id))));
    const usage = parts.find((p) => p.part.type === 'usage')?.part;
    // ticket 661: what the agent says between its steps is part of the conversation, not of the steps: each sentence stays in the flow
    // and only the runs of steps (and thinking) between them fold. A turn reads "what I'm doing → steps → what I found → steps → …".
    // `workEntries` keeps one shared call map, so a result that lands after the next sentence still finds its call.
    const segs: { entries: WorkEntry[]; from: number; to: number; startTs: number }[] = [{ entries: [], from: lead, to: lead, startTs: turn.startedAt }];
    const says: { text: string; id: string; ts: number }[] = [];
    workParts.forEach(({ part, messageId, ts }, i) => {
      if (i < lead) return;
      if (part.type === 'text' && part.text.trim()) {
        segs.at(-1)!.to = i;
        says.push({ text: part.text, id: `${messageId}-${i}`, ts });
        segs.push({ entries: [], from: i + 1, to: i + 1, startTs: ts });
      }
    });
    segs.at(-1)!.to = lastWork + 1;
    // Split the turn's entries at its notes: entry n of `says` is note n.
    let seg = 0;
    for (const entry of entries) {
      if (entry.kind === 'note' && seg < says.length) { seg += 1; continue; }
      segs[seg]!.entries.push(entry);
    }
    turnEntries.push(...segs.flatMap((s) => s.entries));
    const runs = segs.filter((s) => s.entries.length > 0).length;
    // One run of steps (whatever the agent said around it) is the turn's work: its row keeps the turn's time and file count.
    multi = runs > 1;
    const results = new Map<string, Extract<Part, { type: 'tool_result' }>>();
    for (const { part: p } of workParts) if (p.type === 'tool_result' && p.streaming !== true) results.set(p.id, p);
    const endOf = (k: number): number | null => {
      if (live && k === liveSeg) return null;
      if (k < says.length) return says[k]!.ts;
      return workedMs !== null ? turn.startedAt + workedMs : Math.max(segs[k]!.startTs, ...segs[k]!.entries.flatMap((x) => (x.kind === 'tool' && x.call.endedAt !== undefined ? [x.call.endedAt] : [])));
    };
    // The live row is the newest run of steps (a step still running before the agent's latest sentence stays live with it).
    const liveSeg = live ? (segs.findLastIndex((s) => s.entries.length > 0) + 1 || segs.length) - 1 : -1;
    segs.forEach((s, k) => {
      // The live turn always has a row (it carries "Working for …" until the first step lands); otherwise an empty run is no row.
      if (s.entries.length > 0 || k === liveSeg || (!multi && k === Math.max(0, segs.findIndex((x) => x.entries.length > 0)))) {
        const end = endOf(k);
        items.push({
          kind: 'work',
          id: k === 0 ? `work-${parts[0]?.messageId ?? turn.startedAt}` : `work-${says[k - 1]!.id}`,
          durationMs: !multi ? workedMs : end === null ? null : Math.max(0, end - s.startTs),
          startedAt: turn.startedAt,
          ...(multi ? { runStartedAt: s.startTs } : {}),
          entries: s.entries,
          live: k === liveSeg,
          ...(usage?.type === 'usage' ? { usage } : {}),
        });
      }
      // Subagents get their own card under the run that started them, visible without expanding it (the terminal shows them inline).
      for (const { part: p, ts } of workParts.slice(s.from, s.to)) {
        if (p.type !== 'tool_use' || !isAgentCall(p, side)) continue;
        const r = results.get(p.id);
        const task = side.tasks.get(p.id) ?? null;
        const call: ToolCall = { id: p.id, name: p.name, input: p.input, output: r ? stringify(r.output) : null, isError: r?.isError ?? false, ...(r && 'data' in r && r.data !== undefined ? { data: r.data } : {}), ...(ts !== undefined ? { startedAt: ts } : {}) };
        const steps = workEntries((side.children.get(p.id) ?? []).flatMap((m) => m.parts.map((part) => ({ part, ts: m.ts }))));
        const running = task ? task.status === 'running' : live && r === undefined;
        items.push({ kind: 'agent', id: `agent-${p.id}`, call, task, steps, live: running });
      }
      for (const { part: p } of workParts.slice(s.from, s.to)) {
        const findings = p.type === 'tool_use' ? shownReports.get(p.id) : undefined;
        if (p.type === 'tool_use' && findings) items.push({ kind: 'findings', id: `findings-${p.id}`, findings });
      }
      workParts.slice(s.from, s.to).forEach(notice);
      const say = says[k];
      if (say) items.push({ kind: 'text', id: say.id, text: say.text, streaming: false, interim: true });
    });
  }
  const tail = Math.max(lead, lastWork + 1);
  parts.slice(tail).forEach((entry, j) => {
    const { part, messageId } = entry;
    const i = tail + j;
    if (part.type === 'notice') { notice(entry); return; }
    if (part.type === 'text' && part.text.trim()) { const t: Extract<TimelineItem, { kind: 'text' }> = { kind: 'text', id: `${messageId}-${i}`, text: part.text, streaming: false }; items.push(t); finals.push(t); }
    if (part.type === 'files_changed') {
      // The work row carries the count. The files card is always the list under the turn.
      const row = items.findLast((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work');
      if (row && !multi) { row.fileCount = part.files.length; if (part.diff === true) row.diffMessageId = messageId; }
      items.push({ kind: 'files', id: `${messageId}-files`, messageId, files: part.files, diff: part.diff === true, ...(part.source ? { source: part.source } : {}) });
    }
  });
  // ticket 402: a finished turn with steps ends with its summary (what failed, what still runs; the files are the card above, ticket 577), from the turn's own data.
  if (!live && summaryLimits) {
    if (items.some((i) => i.kind === 'work')) {
      const tasks = parts.flatMap(({ part }) => { const t = part.type === 'tool_use' ? side.tasks.get(part.id) : undefined; return t ? [t] : []; });
      const summary = summariseTurn({ entries: turnEntries, tasks, durationMs: workedMs });
      if (summary && summaryDue(summary, summaryLimits)) items.push({ kind: 'summary', id: `${parts[0]?.messageId ?? turn.startedAt}-summary`, summary });
    }
  }
  const last = items.at(-1);
  if (live && last?.kind === 'text' && last.interim !== true) last.streaming = true;
  // ticket 1948: under the answer, one line for each thing the agent (or a helper it started here) wants seen, the newest of a repeat.
  const shownLines = new Map<string, Extract<TimelineItem, { kind: 'shown' }>>();
  const resultOf = new Map(parts.flatMap(({ part }) => (part.type === 'tool_result' && part.streaming !== true ? [[part.id, part] as const] : [])));
  for (const { part: p } of parts) {
    if (p.type !== 'tool_use') continue;
    const inner = isAgentCall(p, side) ? workEntries((side.children.get(p.id) ?? []).flatMap((m) => m.parts.map((part) => ({ part, ts: m.ts })))) : [];
    const calls = [
      { id: p.id, name: p.name, result: resultOf.get(p.id) },
      ...inner.flatMap((e) => (e.kind === 'tool' && e.call.output !== null ? [{ id: e.call.id, name: e.call.name, result: { output: e.call.output, isError: e.call.isError } }] : [])),
    ];
    for (const c of calls) {
      const shown = shownOf(c.name, c.result);
      if (!shown) continue;
      shownLines.delete(shownKey(shown));
      shownLines.set(shownKey(shown), { kind: 'shown', id: `shown-${c.id}`, shown });
    }
  }
  items.push(...shownLines.values());
  // ticket 380: files Claude sent come under the text that introduces them (the turn's last text); with no text they stay under the work row.
  const sent = items.flatMap((i) => (i.kind === 'work' ? sentCalls(i.entries) : []));
  const lastText = finals.at(-1);
  if (sent.length > 0 && lastText) {
    lastText.sent = sent;
    for (const i of items) if (i.kind === 'work') i.sentBelow = true;
  }
  // ticket 1917: a short closing line after a last step never takes the place of the long report before it.
  const B = CALM_SCREEN.answer;
  if (!live && finals.length > 0 && finals.reduce((n, t) => n + t.text.trim().length, 0) <= B.closingMaxChars) {
    const at = items.findLastIndex((i) => i.kind === 'text' && i.interim === true && i.text.trim().length >= B.reportMinChars);
    const said = items[at];
    if (said?.kind === 'text') {
      const { interim: _interim, ...kept } = said;
      const report: Extract<TimelineItem, { kind: 'text' }> = { ...kept };
      items[at] = report;
      finals.unshift(report);
    }
  }
  const prose = finals;
  const final = prose.at(-1);
  for (const t of prose) if (t !== final) t.answerPart = true;
  const usage = parts.find((p) => p.part.type === 'usage')?.part;
  if (!live && final) {
    // ticket 661: rows of a split turn time their own run; the footer keeps the turn's total.
    const timed = !multi && items.some((i) => i.kind === 'work' && i.durationMs !== null);
    final.answer = { markdown: prose.map((p) => p.text.trim()).join('\n\n'), promptId: turn.promptId, ...(usage?.type === 'usage' ? { usage } : {}), ...(timed ? { timeShown: true as const } : {}) };
    const runs = runsFromRows(turn.parts.map((x) => ({ parts: [x.part], ts: x.ts })));
    const ran: TurnChecks = turnChecks(runs);
    if (ran.checks.some((c) => c.id === 'tests' && !c.ok)) {
      const last = runs.findLast((r) => turnChecks([r]).checks.some((c) => c.id === 'tests'));
      const said = last?.result?.output ? testFailureOf(last.result.output) : null;
      if (said) ran.failedTests = said;
    }
    if (ran.checks.length > 0 || ran.unproven.length > 0) final.answer.checks = ran;
    const steps = items.filter((i) => i.kind === 'work' || i.kind === 'agent');
    if (steps.length > 0) final.answer.steps = steps;
    // ticket 1798: the turn's changed files ride on the answer (its result block, ticket 1918); the files row then draws nothing.
    const fr = items.findLast((i): i is Extract<TimelineItem, { kind: 'files' }> => i.kind === 'files');
    if (fr && fr.files.length > 0) { final.answer.changed = { messageId: fr.messageId, files: fr.files, diff: fr.diff }; fr.inAnswer = true; }
  } else if (!live && !final && usage?.type === 'usage') {
    const work = items.findLast((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work');
    if (work) work.footer = true;
  }
  // ticket 1953: a reply that was stopped or failed after making a file still lists it.
  if (!live && !final) {
    const steps = items.filter((i) => i.kind === 'work' || i.kind === 'agent');
    const fr = items.findLast((i): i is Extract<TimelineItem, { kind: 'files' }> => i.kind === 'files');
    if (fr) { if (steps.length > 0) fr.steps = steps; }
    else if (chatOutputs(steps, '').some((r) => r.kind !== 'changed' && !r.sent)) items.push({ kind: 'files', id: `made-${parts[0]?.messageId ?? turn.startedAt}`, messageId: '', files: [], diff: false, steps });
  }
  // ticket 693: the app owns actuals. The turn's last Worked row carries its cost and, when the agent wrote "Expected: …" in this turn, that
  // expectation against the app's own clock for the whole turn (never a figure the agent wrote about itself).
  if (!live) {
    const end = items.findLast((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work');
    if (end) {
      if (usage?.type === 'usage' && usage.costUsd !== null && usage.costUsd > 0) end.turnEnd = true;
      const turnMs = workedMs ?? (usage?.type === 'usage' && usage.durationMs > 0 ? usage.durationMs : null);
      const said = parts.flatMap(({ part }) => (part.type === 'text' ? [part.text] : [])).join('\n');
      const exp = turnMs !== null ? parseExpectation(said) : null;
      if (exp && turnMs !== null) end.expected = { label: exp.label, actualMs: turnMs, over: overExpectation(exp, turnMs) };
    }
    const moved = usage?.type === 'usage' ? turnMovedText(usage) : undefined;
    if (moved && end) end.modelNote = moved;
    else if (moved && final?.answer) final.answer.modelNote = moved;
  } else {
    // ticket 739: the "Expected: …" line is hidden from the reply, so the running row already shows it as a chip (no measured time yet).
    const run = items.findLast((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work' && i.live);
    const exp = run ? parseExpectation(parts.flatMap(({ part }) => (part.type === 'text' ? [part.text] : [])).join('\n')) : null;
    if (run && exp) run.expected = { label: exp.label, actualMs: 0, over: false, live: true };
  }
  return items;
}


/** ticket 1856: the group whose still-open step this row finishes (every part of it is a result for a step another group started), else null. */
function resultHome(m: Message, open: ReadonlyMap<string, Group>): Group | null {
  if (open.size === 0 || m.parts.length === 0) return null;
  let home: Group | null = null;
  for (const p of m.parts) {
    if (p.type !== 'tool_result') return null;
    const g = open.get(p.id);
    if (!g || g.closed || (home && g !== home)) return null;
    home = g;
  }
  return home;
}
function noteOpenCalls(m: Message, g: Group, open: Map<string, Group>): void {
  for (const p of m.parts) if (p.type === 'tool_use') open.set(p.id, g);
}
function forgetResolved(m: Message, open: Map<string, Group>): void {
  for (const p of m.parts) if (p.type === 'tool_result' && p.streaming !== true) open.delete(p.id);
}
interface Group { prompt: Message | null; startedAt: number; msgs: Message[]; closed: boolean; /** ticket 1703 */ restart?: boolean }
interface Cached { startedAt: number; msgs: readonly Message[]; deps: readonly Message[]; live: boolean; working: boolean; items: TimelineItem[] }

/**
 * Per-turn memo keyed by the turn's first message object. Messages are immutable in the store (an update
 * replaces the object), so a turn whose message objects are all the same yields the same item objects, and
 * memoised rows skip re-rendering. While a reply streams only the last turn is rebuilt.
 */
/** One entry per set of summary limits: the thread and a side panel ask with different ones, and must not push each other's turns out. */
const turnCache = new WeakMap<Message, Map<string, Cached>>();
/** A finished turn's reply messages, so the next token does not walk them again. `after` is the message that followed the turn. */
const closedSpan = new WeakMap<Message, { msgs: readonly Message[]; startedAt: number; after: Message | null }>();

function sameRefs(a: readonly Message[], b: readonly Message[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** `span` is the same message objects as `list` from `from` on (a reference walk: cheap next to rebuilding the turn). */
function sameSpan(list: readonly Message[], from: number, span: readonly Message[]): boolean {
  if (from + span.length > list.length) return false;
  for (let k = 0; k < span.length; k++) if (list[from + k] !== span[k]) return false;
  return true;
}

/** ticket 148: a pasted image is saved as `<uuid>.png`: that id is no name for a person. */
const GENERATED_NAME = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64})\.[a-z0-9]+$/i; // a clipboard paste (uuid) or an image from the CLI's record (sha256)
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
/**
 * ticket 148: what each image in the chat is called: its file name when it has a real one (a file dropped in), else
 * "Screenshot N", numbered through the chat in the order they were sent (stable: earlier rows never renumber).
 */
const namesCache = new WeakMap<Message, { len: number; last: Message; msgs: readonly Message[]; names: Map<string, string> }>();

function hasImage(m: Message | undefined): boolean {
  return !!m && m.role === 'user' && m.parts.some((p) => p.type === 'image');
}

export function imageNames(messages: readonly Message[]): Map<string, string> {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const hit = head && last ? namesCache.get(head) : undefined;
  // A streamed token replaces the last message. The ends matching is enough: the middle is the same array the host copied forward.
  const len = messages.length;
  const prefixSame = !!hit && !!last && hit.len === len && len > 0 && messages[0] === hit.msgs[0] && (len < 2 || messages[len - 2] === hit.msgs[len - 2]);
  if (hit && last && prefixSame && (hit.last === last || (!hasImage(hit.last) && !hasImage(last)))) {
    if (hit.last !== last) namesCache.set(head!, { len: messages.length, last, msgs: messages, names: hit.names });
    return hit.names;
  }
  const names = new Map<string, string>();
  let n = 0;
  for (const m of messages) {
    if (m.role !== 'user') continue;
    for (const p of m.parts) {
      if (p.type !== 'image' || names.has(p.path)) continue;
      const base = baseName(p.path);
      names.set(p.path, GENERATED_NAME.test(base) ? `Screenshot ${++n}` : base);
    }
  }
  if (head && last) namesCache.set(head, { len: messages.length, last, msgs: messages, names });
  return names;
}

function userItem(m: Message, names?: ReadonlyMap<string, string>): TimelineItem {
  const images = m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : []));
  const warning = m.parts.find((p) => p.type === 'notice' && p.kind === 'info' && p.tone === 'warning');
  const note = warning ?? m.parts.find((p) => p.type === 'notice' && p.kind === 'info');
  return {
    kind: 'user',
    id: m.id,
    text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'),
    images,
    ...(note?.type === 'notice' ? { note: note.title, ...(note.tone ? { noteTone: note.tone } : {}) } : {}),
    ...(warning && images.length > 0 && !(warning.type === 'notice' && warning.title === DISK_SPACE.copy.notSaved) ? { held: true as const } : {}),
    ...(images.length > 0 && names ? { imageNames: images.map((p) => names.get(p) ?? baseName(p)) } : {}),
    ...(m.paused ? { paused: m.paused } : {}),
    ...(m.queued ? { queued: true as const, queuedAs: m.queuedAs ?? 'next', heldBy: m.heldBy ?? 'cli', ...(m.queuePosition !== undefined ? { queuePosition: m.queuePosition } : {}) } : {}),
    ...(m.delivered && !m.queued ? { delivered: true as const } : {}),
    ...(m.parts.some((p) => p.type === 'text' && p.via === 'phone') ? { via: 'phone' as const } : {}),
    ...reviewParts(m),
  };
}

/** ticket 1166: the review comments and the agent note of a user message, when it has them. */
function reviewParts(m: Message): { reviewComments?: { id: string; path: string; line: number; endLine: number; text: string }[]; agentNote?: string } {
  const rc = m.parts.find((p) => p.type === 'review_comments');
  const an = m.parts.find((p) => p.type === 'agent_note');
  return { ...(rc?.type === 'review_comments' ? { reviewComments: rc.items } : {}), ...(an?.type === 'agent_note' ? { agentNote: an.text } : {}) };
}

/**
 * ticket 357: a `!` run as a Bash tool step: "Exit code N" leads a failed run's output (the Bash convention every viewer already
 * reads), a running one has no output yet but its text so far in `partial`. Cached per part: an unchanged row is the same object.
 */
const shellCallCache = new WeakMap<ShellPart, ToolCall>();
export function shellCall(id: string, p: ShellPart): ToolCall {
  const hit = shellCallCache.get(p);
  if (hit) return hit;
  const running = p.status === 'running';
  const failed = p.status === 'failed';
  const output = running ? null
    : failed && p.exitCode !== null && p.exitCode !== undefined ? `Exit code ${p.exitCode}\n${p.output}`
    : failed ? `${p.error ? `${p.error}\n` : ''}${p.output}`
    : p.output;
  const call: ToolCall = {
    id, name: 'Bash', input: { command: p.command }, output, isError: failed, startedAt: p.startedAt,
    ...(p.endedAt !== undefined ? { endedAt: p.endedAt } : {}), ...(running ? { partial: p.output } : {}),
  };
  shellCallCache.set(p, call);
  return call;
}
const shellItemCache = new WeakMap<Message, TimelineItem>();
function shellItem(m: Message): TimelineItem | null {
  if (m.role !== 'system') return null;
  const part = m.parts.find((p): p is ShellPart => p.type === 'shell');
  if (!part) return null;
  let item = shellItemCache.get(m);
  if (!item) { item = { kind: 'shell', id: m.id, part, call: shellCall(m.id, part) }; shellItemCache.set(m, item); }
  return item;
}

const syncedPart = (m: Message) => (m.role === 'system' ? m.parts.find((p) => p.type === 'synced') : undefined);
/** Queued items are rebuilt only when their message object changes. */
const queuedCache = new WeakMap<Message, TimelineItem>();
/** The subagent steps and task rows a turn's Agent calls read (part of its memo key). */
function sideDeps(g: Group, side: Side, taskMsgs: ReadonlyMap<string, Message>): Message[] {
  const deps: Message[] = [];
  for (const m of g.msgs) {
    for (const p of m.parts) {
      if (p.type !== 'tool_use') continue;
      const kids = side.children.get(p.id);
      if (kids) deps.push(...kids);
      const t = taskMsgs.get(p.id);
      if (t) deps.push(t);
    }
  }
  return deps;
}

function groupItems(g: Group, live: boolean, working: boolean, side: Side, taskMsgs: ReadonlyMap<string, Message>, names: ReadonlyMap<string, string>, summaryLimits?: EndOfTurnLimits): TimelineItem[] {
  const key = g.prompt ?? g.msgs[0];
  if (!key) return [];
  const deps = sideDeps(g, side, taskMsgs);
  const lim = summaryLimits ? `${summaryLimits.minDurationMs}|${summaryLimits.minSteps}` : '';
  let per = turnCache.get(key);
  if (!per) { per = new Map(); turnCache.set(key, per); }
  const hit = per.get(lim);
  if (hit && hit.live === live && hit.working === working && hit.startedAt === g.startedAt && sameRefs(hit.msgs, g.msgs) && sameRefs(hit.deps, deps)) return hit.items;
  const turn: Turn = { startedAt: g.startedAt, promptId: g.prompt?.id ?? null, parts: [] };
  for (const m of g.msgs) for (const part of m.parts) turn.parts.push({ part, messageId: m.id, ts: m.ts });
  // The key is the prompt object itself, so a cached prompt item is still current when only the reply changed.
  const prompt = g.prompt ? (hit?.items[0]?.kind === 'user' ? hit.items[0] : userItem(g.prompt, names)) : null;
  const items = [...(prompt ? [prompt] : []), ...foldTurn(turn, live, side, working, summaryLimits)];
  per.set(lim, { startedAt: g.startedAt, msgs: g.msgs, deps, live, working, items });
  return items;
}

/**
 * ticket 144/145: a user row the CLI wrote for itself (stored by v0.1.16 and earlier as a plain user message: a slash
 * command's `<local-command-stdout>`, `!` bash, injected context) is read the way the host now reads it: a calm notice
 * line, the bare command, or nothing. Same object out for an ordinary prompt (the turn memo stays valid).
 */
const cliRowCache = new WeakMap<Message, Message | null>();
function readCliRow(m: Message): Message | null {
  if (m.role !== 'user' || m.queued || !m.parts.some((p) => p.type === 'text' && (p.text.includes('<') || p.text.includes('[Request interrupted')))) return m;
  const hit = cliRowCache.get(m);
  if (hit !== undefined) return hit;
  const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
  const cli = classifyUserText(text);
  const others = m.parts.filter((p) => p.type !== 'text');
  let out: Message | null;
  if (cli.kind === 'prompt') out = cli.text === text ? m : { ...m, parts: [{ type: 'text', text: cli.text }, ...others] };
  else if (cli.kind === 'command') out = { ...m, parts: [{ type: 'text', text: cli.text }, ...others] };
  else if (cli.kind === 'interrupt') out = { ...m, role: 'system', parts: [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }] };
  else if (cli.kind === 'hidden') out = others.length > 0 ? { ...m, parts: others } : null;
  else out = { ...m, role: 'system', parts: [{ type: 'notice', kind: 'info', title: cli.title, ...(cli.detail ? { detail: cli.detail } : {}), ...(cli.tone === 'error' ? { tone: 'error' as const } : {}) }] };
  cliRowCache.set(m, out);
  return out;
}

/**
 * ticket 145: an "Updated from terminal" marker written by v0.1.16 for rows that were only the CLI's own lines (e.g. the
 * output of /compact run in the chat). Its rows carry the marker's timestamp; when none of them is a turn, the marker goes.
 */
function emptySyncMarkers(raw: readonly Message[], read: readonly (Message | null)[]): Set<string> {
  const out = new Set<string>();
  raw.forEach((m, i) => {
    if (syncedPart(m)?.type !== 'synced') return;
    let rows = 0; let turns = 0;
    for (let j = i + 1; j < raw.length; j++) {
      const r = raw[j]!;
      if (r.ts !== m.ts || syncedPart(r)) break;
      rows += 1;
      const shown = read[j];
      if (shown && shown.role !== 'system') turns += 1;
    }
    if (rows > 0 && turns === 0) out.add(m.id);
  });
  return out;
}

/** Where the repair divider goes: before the first prompt or divider at or after the first row the repair left out (else at the end). */
function repairDividerAt(stored: readonly Message[], firstHiddenId: string, shown: readonly Message[]): string | null {
  const from = stored.findIndex((m) => m.id === firstHiddenId);
  const kept = new Set(shown.map((m) => m.id));
  for (let i = from; i < stored.length; i++) {
    const m = stored[i]!;
    if (kept.has(m.id) && ((m.role === 'user' && !m.queued) || syncedPart(m))) return m.id;
  }
  return null;
}

/**
 * `summaryLimits` (ticket 402): given, a finished turn past them ends with its summary card; left out, no card is built (copy, export, fold-all).
 * `rawTranscript`: rows a CLI replay repeated are shown as stored; by default the chat view shows each once (replayRepair).
 */
const timelineCache = new WeakMap<object, { key: string; len: number; last: Message | undefined; items: TimelineItem[] }>();

/** The newest build of a chat (by its first message) for each set of options: streamed words are put into it (see `withStreamedWords`). */
interface Built { stored: readonly Message[]; corrected: readonly Message[]; items: TimelineItem[] }
const builtByHead = new WeakMap<Message, Map<string, Built>>();
function noteBuilt(key: string, built: Built): void {
  const head = built.stored[0];
  if (!head) return;
  const per = builtByHead.get(head);
  if (per) per.set(key, built); else builtByHead.set(head, new Map([[key, built]]));
}

/**
 * ticket 1901: while a reply streams, every frame changes the words of one message and nothing else. Nothing in the build reads those words
 * except the row that shows them, so the last build is taken as it is with that one row replaced: no pass walks the chat again, and every
 * other row stays the same object. Returns null whenever that is not certain (a new row, a step, a repaired chat, words a rule does read);
 * the full build below then runs.
 */
function withStreamedWords(prev: Built, stored: readonly Message[]): Built | null {
  const at = onlyChange(prev.stored, stored);
  if (at < 0) return null;
  const before = prev.stored[at]!;
  const msg = stored[at]!;
  const words = grownWords(before, msg);
  if (!words || words.was.text.trim() === '' || words.now.text.trim() === '') return null;
  if (prev.corrected[at] !== before) return null;
  const items = patchedRow(prev.items, stored, at, words);
  if (!items) return null;
  let corrected = stored;
  if (prev.corrected !== prev.stored) { const copy = prev.corrected.slice(); copy[at] = msg; corrected = copy; }
  return repairAfterWords(prev.corrected, corrected, at) ? { stored, corrected, items } : null;
}

function patchedRow(items: readonly TimelineItem[], stored: readonly Message[], at: number, { was, now }: { was: Words; now: Words }): TimelineItem[] | null {
  const put = (i: number, item: TimelineItem): TimelineItem[] => { const out = items.slice(); out[i] = item; return out; };
  if (now.type === 'text') {
    // The words of the running reply; "Expected: …" in them moves the chip on the turn's work row.
    if (parseExpectation(was.text)?.label !== parseExpectation(now.text)?.label) return null;
    const i = items.findLastIndex((x) => x.kind === 'text' && x.streaming && x.text === was.text && x.id.startsWith(`${stored[at]!.id}-`));
    const row = items[i];
    return row?.kind === 'text' ? put(i, { ...row, text: now.text }) : null;
  }
  // A thought is the last entry of the running work row when only waiting messages follow it.
  for (let i = at + 1; i < stored.length; i++) if (!stored[i]!.queued || stored[i]!.paused) return null;
  const i = items.findLastIndex((x) => x.kind === 'work' && x.live);
  const row = items[i];
  const last = row?.kind === 'work' ? row.entries.at(-1) : undefined;
  if (row?.kind !== 'work' || last?.kind !== 'thinking') return null;
  // Thoughts with no step between them are one entry, joined as `workEntries` joins them.
  const joined = `\n\n${was.text.trimStart()}`;
  const text = last.text === was.text ? now.text : last.text.endsWith(joined) ? `${last.text.slice(0, -joined.length)}\n\n${now.text.trimStart()}` : null;
  return text === null ? null : put(i, { ...row, entries: [...row.entries.slice(0, -1), { kind: 'thinking', text }] });
}

export function buildTimeline(stored: readonly Message[], working: boolean, summaryLimits?: EndOfTurnLimits, rawTranscript = false, agent?: string): TimelineItem[] {
  const cacheKey = `${working}|${rawTranscript}|${agent ?? ''}|${summaryLimits ? `${summaryLimits.minDurationMs}|${summaryLimits.minSteps}` : ''}`;
  const cached = timelineCache.get(stored);
  if (cached && cached.key === cacheKey && cached.len === stored.length && cached.last === stored[stored.length - 1]) return cached.items;
  const prev = stored[0] ? builtByHead.get(stored[0])?.get(cacheKey) : undefined;
  const streamed = prev && prev.stored !== stored ? withStreamedWords(prev, stored) : null;
  if (streamed) {
    noteBuilt(cacheKey, streamed);
    timelineCache.set(stored, { key: cacheKey, len: stored.length, last: stored[stored.length - 1], items: streamed.items });
    return streamed.items;
  }
  // ticket 1519: older stored replies booked the chat's running total as one reply's cost; show each reply's own share.
  const corrected = withCorrectedCosts(stored, agent);
  const repair = repairReplays(corrected);
  const raw = rawTranscript ? corrected : repair.messages;
  const dividerAt = repair.firstHiddenId ? repairDividerAt(corrected, repair.firstHiddenId, raw) : null;
  const divider: TimelineItem | null = repair.firstHiddenId ? { kind: 'repaired', id: `repaired:${repair.firstHiddenId}`, hidden: repair.hidden, raw: rawTranscript } : null;
  const read = raw.map(readCliRow);
  const hiddenMarkers = emptySyncMarkers(raw, read);
  const messages = read.filter((m): m is Message => m !== null && !hiddenMarkers.has(m.id));
  const names = imageNames(raw);
  const groups: (Group | { synced: TimelineItem })[] = [];
  const queued: Message[] = [];
  const children = new Map<string, Message[]>();
  const tasks = new Map<string, TaskPart>();
  const taskMsgs = new Map<string, Message>();
  let g: Group | null = null;
  const noteSide = (m: Message): boolean => {
    if (m.parentToolUseId) {
      const list = children.get(m.parentToolUseId);
      if (list) list.push(m); else children.set(m.parentToolUseId, [m]);
      return true;
    }
    for (const p of m.parts) {
      if (p.type === 'task' && p.toolUseId) { tasks.set(p.toolUseId, p); taskMsgs.set(p.toolUseId, m); }
    }
    return false;
  };
  const rememberClosed = (after: Message | null) => {
    if (g?.prompt && g.closed) closedSpan.set(g.prompt, { msgs: g.msgs, startedAt: g.startedAt, after });
  };
  let afterRestart = false;
  const openCalls = new Map<string, Group>();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    // ticket 1878: a paused message stays where it was sent; it starts no turn and ends none.
    if (m.paused) { groups.push({ synced: userItem(m, names) }); continue; }
    // ticket 63: a queued message is not part of any turn yet (Claude has not seen it): it waits at the bottom.
    if (m.queued) { queued.push(m); continue; }
    // ticket 62: a subagent's own steps nest under its Agent call, never in the main flow (its prompt is not a turn).
    if (noteSide(m)) continue;
    // ticket 1856: a message the person sent while a step ran starts a new group, but that step's result belongs to the group that started it.
    const home = resultHome(m, openCalls);
    if (home && home !== g) { home.msgs.push(m); forgetResolved(m, openCalls); continue; }
    if (divider && m.id === dividerAt) { rememberClosed(m); groups.push({ synced: divider }); g = null; }
    // ticket 357: a `!` run is its own row in the order it happened; it never joins or ends a turn.
    const ran = shellItem(m);
    if (ran) { groups.push({ synced: ran }); continue; }
    const synced = syncedPart(m);
    if (synced?.type === 'synced') {
      rememberClosed(m);
      groups.push({ synced: { kind: 'synced', id: m.id, count: synced.count, ...(synced.note ? { note: synced.note } : {}), ...(synced.fork ? { fork: true } : {}), ...(synced.fork && synced.chatLeaf ? { branchable: true } : {}), ...(synced.source === 'self' ? { self: true as const } : {}), ...(synced.restart ? { restart: true as const } : {}) } });
      afterRestart = synced.restart === true;
      g = null;
      continue;
    }
    if (m.role === 'system' && m.parts.some((p) => p.type === 'notice' && p.kind === 'restarted' && p.title === RESTART_RESUME.copy.continuedRow)) afterRestart = true;
    else if (isPrompt(m)) afterRestart = false;
    if (isPrompt(m)) {
      const hit = closedSpan.get(m);
      const end = hit ? i + 1 + hit.msgs.length : -1;
      const afterMsg = hit && end <= messages.length ? (end < messages.length ? messages[end]! : null) : undefined;
      // Every row must be the same object, not only the ends: a background task's row is replaced in place inside a finished turn
      // (its progress and its end arrive after the turn closed), and a stale copy kept its sub-agent "running" (ticket 1143).
      if (hit && hit.msgs.length > 0 && end <= messages.length && afterMsg === hit.after && sameSpan(messages, i + 1, hit.msgs)) {
        rememberClosed(m);
        for (const child of hit.msgs) noteSide(child);
        g = { prompt: m, startedAt: hit.startedAt, msgs: hit.msgs as Message[], closed: true };
        groups.push(g);
        i = end - 1;
        continue;
      }
      rememberClosed(m);
      g = { prompt: m, startedAt: m.ts, msgs: [], closed: false };
      groups.push(g);
    } else if (g && g.closed && !isMeta(m) && unanswered(g)) {
      // ticket 1495: the person's prompt closed before any reply (an earlier turn's summary landed after it was sent), so this reply is
      // its answer, not a turn the agent began on its own ("Continued on its own" under a message the owner had just sent).
      g.msgs.push(m);
      g.closed = closesTurn(m);
    } else if (!g || (g.closed && !isMeta(m))) {
      // A reply after a finished turn with no prompt of its own: Claude went on by itself (a background task finished).
      rememberClosed(m);
      g = { prompt: null, startedAt: m.ts, msgs: [m], closed: closesTurn(m), ...(afterRestart ? { restart: true } : {}) };
      groups.push(g);
    } else {
      g.msgs.push(m);
      if (closesTurn(m)) g.closed = true;
    }
    if (g && !g.closed) noteOpenCalls(m, g, openCalls);
    if (g && m.parts.some((p) => p.type === 'tool_result')) forgetResolved(m, openCalls);
  }
  rememberClosed(null);
  const side: Side = { children, tasks };
  let lastTurn = -1;
  let lastClosed = -1;
  // The newest group the agent wrote in: it only goes on after its open steps are over, so a still-open step before that was cut off, not running.
  let lastReply = -1;
  groups.forEach((grp, i) => {
    if ('synced' in grp) return;
    lastTurn = i;
    if (grp.closed) lastClosed = i;
    if (grp.msgs.some((m) => m.role === 'assistant')) lastReply = i;
  });
  const replyModels = turnModels(groups);
  const out: TimelineItem[] = [];
  groups.forEach((grp, i) => {
    if ('synced' in grp) out.push(grp.synced);
    else {
      const live = working && (i === lastTurn || (i > lastClosed && i >= lastReply && openCalls.size > 0 && [...openCalls.values()].includes(grp)));
      const items = groupItems(grp, live, working, side, taskMsgs, names, summaryLimits);
      out.push(...((!live && grp.prompt === null ? foldEmptyReply(items, grp.restart === true) : null) ?? withLead(items, grp.prompt === null, replyModels[i], live, grp.restart === true)));
      // ticket 1755: a turn the person typed that the agent did not act on says so, with Resend.
      if (!live && grp.prompt && !grp.prompt.queued && promptText(grp.prompt) !== '' && !promptText(grp.prompt).startsWith('/')
        && UNACTED_TURN.isUnacted({ typed: true, replies: items.flatMap((it) => (it.kind === 'text' ? [it.text] : [])), acted: items.some((it) => it.kind === 'agent' || it.kind === 'files' || it.kind === 'shell' || (it.kind === 'work' && it.entries.length > 0)) })) {
        out.push({ kind: 'notice', id: `${UNACTED_TURN.idPrefix}${grp.prompt.id}`, part: { type: 'notice', kind: 'info', title: UNACTED_TURN.copy.line } });
      }
    }
  });
  foldCompactions(out);
  foldAgentReplies(out);
  foldHelperJobs(out, chatTasks(stored));
  foldHookNotices(out);
  foldTaskEnds(out);
  foldRepeatedBlocks(out);
  foldRepeatedBypass(out);
  dropRepeatedStops(out);
  foldModelCommands(out);
  markRepeatedModels(out);
  if (divider && dividerAt === null) out.push(divider);
  // The replay stopped the CLI before it answered: prompts at the end of a repaired chat with no reply say so (they are not waiting).
  if (divider && !rawTranscript && !working) {
    let end = out.length;
    while (end > 0 && out[end - 1]!.kind === 'notice') end--; // a restart or stop row after them changes nothing
    let n = 0;
    while (n < end && out[end - 1 - n]!.kind === 'user') n++;
    if (n > 0 && out.indexOf(divider) < end - n) {
      out.splice(end, 0, { kind: 'notice', id: `${divider.id}:unanswered`, part: { type: 'notice', kind: 'info', title: TRANSCRIPT_REPAIR.copy.unanswered(n) } });
    }
  }
  for (const m of queued) {
    let item = queuedCache.get(m);
    if (!item) { item = userItem(m, names); queuedCache.set(m, item); }
    out.push(item);
  }
  timelineCache.set(stored, { key: cacheKey, len: stored.length, last: stored[stored.length - 1], items: out });
  if (raw === corrected && !divider) noteBuilt(cacheKey, { stored, corrected, items: out });
  return out;
}

/**
 * A background helper's "finished" notice belongs to its agent row: the reply moves onto that row (folded there) and the
 * notice row leaves the main thread. A notice with no agent row of its own (a background shell) stays where it was.
 * Copied once per (row, notice), so an unchanged chat keeps the same objects.
 */
const replyCache = new WeakMap<TimelineItem, Map<NoticePart, TimelineItem>>();
function foldAgentReplies(out: TimelineItem[]): void {
  const rows = new Map<string, number>();
  for (let i = 0; i < out.length; i++) {
    const it = out[i]!;
    if (it.kind === 'agent' && it.task?.taskId) { rows.set(it.task.taskId, i); continue; }
    if (it.kind !== 'notice' || it.part.kind !== 'task_done' || !it.part.taskId) continue;
    const at = rows.get(it.part.taskId);
    if (at === undefined) continue;
    const row = out[at]!;
    let per = replyCache.get(row);
    if (!per) { per = new Map(); replyCache.set(row, per); }
    let next = per.get(it.part);
    if (!next) { next = { ...(row as Extract<TimelineItem, { kind: 'agent' }>), reply: it.part }; per.set(it.part, next); }
    out[at] = next;
    out.splice(i, 1);
    i -= 1;
  }
}

/** ticket 1599: the row id of a helper's folded commands (the row opens the Agents panel). */
export const HELPER_JOBS_PREFIX = 'helper-jobs:';
const helperJobsCache = new WeakMap<NoticePart, { n: number; name: string; item: TimelineItem }>();
/**
 * ticket 1599: the end notices of a HELPER'S own shell jobs (tasks whose `parentTaskId` is a helper agent's task) are not rows of the lead chat.
 * They fold into ONE quiet line per helper ("Helper A ran 14 commands · see them in the Agents panel"), at the place of its first one.
 * A job whose task the chat does not hold, or with no parent, is the lead's own and stays a row.
 */
function foldHelperJobs(out: TimelineItem[], tasks: readonly TaskPart[]): void {
  const byId = new Map(tasks.map((t) => [t.taskId, t]));
  const helperOf = (t: TaskPart | undefined): TaskPart | undefined => {
    const parent = t?.parentTaskId ? byId.get(t.parentTaskId) : undefined;
    return parent?.taskType === 'local_agent' ? parent : undefined;
  };
  const counts = new Map<string, number>();
  for (const t of tasks) { const h = t.taskType !== 'local_agent' ? helperOf(t) : undefined; if (h) counts.set(h.taskId, (counts.get(h.taskId) ?? 0) + 1); }
  if (counts.size === 0) return;
  const placed = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    const it = out[i]!;
    if (it.kind !== 'notice' || it.part.kind !== 'task_done' || !it.part.taskId) continue;
    const t = byId.get(it.part.taskId);
    const h = t && t.taskType !== 'local_agent' ? helperOf(t) : undefined;
    if (!h) continue;
    if (placed.has(h.taskId)) { out.splice(i, 1); i -= 1; continue; }
    placed.add(h.taskId);
    const n = counts.get(h.taskId) ?? 1;
    const name = (h.purpose ?? h.description ?? '').split('\n')[0]!.trim() || h.subagentType || STEP_ROWS.helperName;
    const hit = helperJobsCache.get(it.part);
    if (hit && hit.n === n && hit.name === name) { out[i] = hit.item; continue; }
    const item: TimelineItem = { kind: 'notice', id: `${HELPER_JOBS_PREFIX}${h.taskId}`, part: { type: 'notice', kind: 'info', title: STEP_ROWS.helperRan(name, n), taskId: h.taskId } };
    helperJobsCache.set(it.part, { n, name, item });
    out[i] = item;
  }
}

/**
 * ticket 823: marks the first work or prose row of a turn as its lead, with the turn's usage (the model that answered) when it is known.
 * Copied once per source row and lead (the turn memo hands back the same rows), so an unchanged turn stays the same objects.
 */
/**
 * Ticket 1605: the whole reply to an automatic notice is an empty acknowledgement ("No response requested."): one quiet "Continued on its own" row
 * that opens to the text, never an answer bubble. Anything else in the turn (a tool step, a second text, a summary) keeps the turn as it is.
 */
const emptyReplyCache = new WeakMap<TimelineItem, TimelineItem>();
const emptyRestartCache = new WeakMap<TimelineItem, TimelineItem>();
function foldEmptyReply(items: TimelineItem[], restart = false): TimelineItem[] | null {
  // ticket 1703: the "Continued after restart" line may share the group; it stays, the empty reply after it folds.
  const isRestartLine = (i: TimelineItem): boolean => i.kind === 'notice' && i.part.type === 'notice' && i.part.kind === 'restarted';
  const rest = items.filter((i) => !isRestartLine(i));
  const only = rest.length === 1 ? rest[0]! : undefined;
  if (only?.kind !== 'text' || only.streaming || !EMPTY_REPLIES.isEmpty(only.text)) return null;
  const cache = restart ? emptyRestartCache : emptyReplyCache;
  let row = cache.get(only);
  if (!row) { row = { kind: 'notice', id: only.id, part: { type: 'notice', kind: 'info', title: restart ? RESTART_RESUME.copy.resumedMarker : PROVENANCE.copy.onItsOwn, ...(only.text.trim() ? { detail: only.text.trim() } : {}) } }; cache.set(only, row); }
  return [...items.filter(isRestartLine), row];
}

const leadCache = new WeakMap<TimelineItem, Map<string, TimelineItem>>();
function withLead(items: TimelineItem[], self: boolean, model?: ReplyModel, live = false, restart = false): TimelineItem[] {
  const at = items.findIndex((i) => i.kind === 'work' || i.kind === 'text');
  if (at < 0) return items;
  const usage = items.map(footerUsage).find((u): u is Usage => u !== undefined);
  const src = items[at]!;
  const key = `${self}|${usage?.model ?? ''}|${usage?.requestedModel ?? ''}|${usage?.profileId ?? ''}|${model?.id ?? ''}|${model?.name ?? ''}|${model?.derived ? 1 : 0}|${live}|${restart ? 1 : 0}`;
  let per = leadCache.get(src);
  if (!per) { per = new Map(); leadCache.set(src, per); }
  let lead = per.get(key);
  if (!lead) { lead = { ...src, lead: { ...(usage ? { usage } : {}), ...(self ? { self: true as const } : {}), ...(self && restart ? { restart: true as const } : {}), ...(model ? { model } : {}), ...(live ? { live: true as const } : {}) } } as TimelineItem; per.set(key, lead); }
  const out = items.slice();
  out[at] = lead;
  return out;
}

/** ticket 1380: the model a turn's own record names: its usage (the agent's report, else what the turn was sent with), else its Worked row. */
function ownModel(msgs: readonly Message[]): string | undefined {
  for (const m of msgs) for (const p of m.parts) if (p.type === 'usage' && p.model) return p.model;
  for (const m of msgs) for (const p of m.parts) if (p.type === 'worked' && p.model) return p.model;
  return undefined;
}

/** ticket 1380: the model a "Model changed to …" line moved the chat to: its stored id, else (an older line) the name in its title. */
const [SWITCH_HEAD, SWITCH_TAIL] = MODELS.switched.title('\u0000', '\u0001').split('\u0000') as [string, string];
const SWITCH_SEP = SWITCH_TAIL.slice(0, SWITCH_TAIL.indexOf('\u0001'));
function switchOf(m: Message): Switch | undefined {
  if (m.role !== 'system' || !m.id.startsWith(MODELS.switched.idPrefix)) return undefined;
  const n = m.parts.find((p) => p.type === 'notice');
  if (n?.type !== 'notice') return undefined;
  const from = n.switchedFrom ? { from: { id: n.switchedFrom } } : {};
  if (n.switchedModel) return { to: { id: n.switchedModel }, ...from };
  if (!n.title.startsWith(SWITCH_HEAD)) return undefined;
  const rest = n.title.slice(SWITCH_HEAD.length);
  const cut = rest.lastIndexOf(SWITCH_SEP);
  const name = (cut < 0 ? rest : rest.slice(0, cut)).trim();
  return name === '' ? undefined : { to: { name }, ...from };
}

/**
 * ticket 1380: the model that wrote each turn, read from the stored history only (never the chat's model now). A turn with its own
 * record names that. An older turn with none is named from the chat's "Model changed to …" lines: the model in force at that point (the
 * last line or record before it, else the next record before any change). A chat with no such lines leaves older turns unnamed, since
 * nothing says which model they ran on. Nothing stored is rewritten: this is read each time the chat is shown.
 */
function turnModels(groups: readonly (Group | { synced: TimelineItem })[]): (ReplyModel | undefined)[] {
  const info = groups.map((grp) => {
    if ('synced' in grp) return { own: undefined, before: undefined as Switch | undefined, after: undefined as Switch | undefined, turn: false };
    const msgs = grp.prompt ? [grp.prompt, ...grp.msgs] : grp.msgs;
    const firstReply = msgs.findIndex((m) => m.role === 'assistant');
    let before: Switch | undefined;
    let after: Switch | undefined;
    msgs.forEach((m, k) => { const sw = switchOf(m); if (!sw) return; if (firstReply < 0 || k < firstReply) before = sw; after = sw; });
    const own = ownModel(grp.msgs);
    return { own: own === undefined ? undefined : { id: own }, before, after, turn: true };
  });
  const switches = info.some((t) => t.after !== undefined);
  const out: (ReplyModel | undefined)[] = [];
  let cur: ReplyModel | undefined;
  info.forEach((t, i) => {
    if (t.before) cur = t.before.to;
    if (t.own) { out[i] = t.own; cur = t.own; }
    else if (t.turn && switches) {
      let found = cur;
      // Before any record or line: the next record names it, or the next change line's "from", while no change came in between.
      if (!found) {
        const own = t.after && t.after !== t.before ? t.after : undefined;
        if (own) found = own.from;
        else {
          for (let j = i + 1; j < info.length; j++) {
            const n = info[j]!;
            if (n.before) { found = n.before.from; break; }
            if (n.own) { found = n.own; break; }
            if (n.after) { found = n.after.from; break; }
          }
        }
      }
      out[i] = found ? { ...found, derived: true } : undefined;
    }
    if (t.after) cur = t.after.to;
  });
  return out;
}

/**
 * ticket 187: every finished reply carries a quiet footer (model · tokens · time). One that names the same model as the
 * footer before it leaves the name and the input out ("35 out · 2s"); the name comes back when the model changes.
 * Items are shared with the per-turn memo, so a repeat is a copy (cached per source item and never mutated).
 */
const quietCache = new WeakMap<TimelineItem, TimelineItem>();
const footerUsage = (i: TimelineItem): Usage | undefined => (i.kind === 'text' ? i.answer?.usage : i.kind === 'work' && i.footer ? i.usage : undefined);
function markRepeatedModels(out: TimelineItem[]): void {
  let prev: string | undefined;
  out.forEach((item, idx) => {
    const u = footerUsage(item);
    if (!u) return;
    // ticket 202: a change of effort / fast mode / style brings the full footer back too.
    const key = u.model === undefined ? undefined : `${u.model}|${u.effort ?? ''}|${u.fastMode ? 'fast' : ''}|${u.outputStyle ?? ''}`;
    const same = key !== undefined && key === prev;
    prev = key;
    if (!same) return;
    let quiet = quietCache.get(item);
    if (!quiet) {
      quiet = item.kind === 'text' && item.answer ? { ...item, answer: { ...item.answer, sameModel: true as const } } : { ...item, sameModel: true as const } as TimelineItem;
      quietCache.set(item, quiet);
    }
    out[idx] = quiet;
  });
}

/**
 * ticket 735: a compaction is ONE quiet row. The typed `/compact` and the SessionStart hook lines the CLI prints around it
 * fold into the row's expandable detail; "Context compacted · N→M tokens" is all that shows. A failed compaction stays loud.
 */
const compactCache = new WeakMap<NoticePart, { key: string; item: TimelineItem }>();
function foldCompactions(items: TimelineItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.kind !== 'notice' || it.part.kind !== 'compact' || it.part.tone === 'error' || it.group) continue;
    const drop: number[] = [];
    const hooks: NoticePart[] = [];
    let j = i - 1;
    while (j >= 0) {
      const h = items[j]!;
      if (h.kind === 'notice' && h.part.kind === 'hook' && COMPACT_ROW.hookEvent.test(h.part.detail ?? '')) { hooks.unshift(h.part); drop.push(j); j--; } else break;
    }
    // The typed /compact sits just before the hook lines (a message sent meanwhile may sit between).
    let manual = false;
    for (let k = j, n = 0; k >= 0 && n < COMPACT_ROW.lookBack; k--, n++) {
      const c = items[k]!;
      if (c.kind === 'user' && COMPACT_ROW.command.test(c.text.trim())) { manual = true; drop.push(k); break; }
      if (c.kind !== 'user') break;
    }
    const auto = !manual && COMPACT_ROW.autoTitle.test(it.part.title);
    const names = hooks.map((h) => h.title.replace(/^#{1,6}\s+/, '').trim()).filter(Boolean);
    const d = COMPACT_ROW.detail;
    const lines = [
      manual ? d.manual : auto ? d.auto : '',
      ...(it.part.preTokens !== undefined ? [d.before(formatTokens(it.part.preTokens))] : []),
      ...(it.part.postTokens !== undefined ? [d.after(formatTokens(it.part.postTokens))] : []),
      ...(names.length ? [d.hooks([...new Set(names)].join(', '))] : []),
    ].filter(Boolean);
    const key = `${lines.join('\n')}|${it.part.preTokens}|${it.part.postTokens}`;
    const hit = compactCache.get(it.part);
    const item: TimelineItem = hit && hit.key === key ? hit.item
      : { kind: 'notice', id: it.id, part: { ...it.part, title: COMPACT_ROW.title, ...(lines.length ? { detail: lines.join('\n') } : {}) } };
    compactCache.set(it.part, { key, item });
    items[i] = item;
    for (const k of drop.sort((a, b) => b - a)) { items.splice(k, 1); i--; }
  }
}

/**
 * ticket 146: hook output is context for Claude, not conversation: a run of hook lines (SessionStart prints several at
 * every start, resume and compaction) folds into one quiet, expandable row. A hook that blocked stays its own row.
 */
const isQuietHook = (i: TimelineItem): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice' && i.part.kind === 'hook' && i.part.tone !== 'warning';
const hookGroupCache = new WeakMap<NoticePart, { parts: NoticePart[]; item: TimelineItem }>();
function foldHookNotices(items: TimelineItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const first = items[i]!;
    if (!isQuietHook(first)) continue;
    let j = i + 1;
    while (j < items.length && isQuietHook(items[j]!)) j++;
    if (j - i < 2) continue;
    const parts = items.slice(i, j).map((x) => (x as Extract<TimelineItem, { kind: 'notice' }>).part);
    // Same parts as last build = the same row object (the row memo holds).
    const hit = hookGroupCache.get(first.part);
    const item = hit && hit.parts.length === parts.length && hit.parts.every((p, k) => p === parts[k])
      ? hit.item : { kind: 'notice' as const, id: first.id, part: first.part, group: parts };
    hookGroupCache.set(first.part, { parts, item });
    items.splice(i, j - i, item);
  }
}

/**
 * ticket 1495: background tasks that end together are one row. A restart stops every worker at once and each one wrote its own
 * "Background task stopped" line (7 rows, some open, some folded, each with a done tick). A run of two or more task-end
 * status lines becomes one notice with `group`; a written reply keeps its own row.
 */
const isTaskEnd = (i: TimelineItem): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice' && !i.group && isGroupableEnd(i.part);
const taskEndCache = new WeakMap<NoticePart, { parts: NoticePart[]; item: TimelineItem }>();
function foldTaskEnds(items: TimelineItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const first = items[i]!;
    if (!isTaskEnd(first)) continue;
    let j = i + 1;
    while (j < items.length && isTaskEnd(items[j]!)) j++;
    if (j - i < 2) continue;
    const parts = items.slice(i, j).map((x) => (x as Extract<TimelineItem, { kind: 'notice' }>).part);
    const hit = taskEndCache.get(first.part);
    const item = hit && hit.parts.length === parts.length && hit.parts.every((p, k) => p === parts[k])
      ? hit.item : { kind: 'notice' as const, id: first.id, part: first.part, group: parts };
    taskEndCache.set(first.part, { parts, item });
    items.splice(i, j - i, item);
  }
}

/** ticket 313: the same hook refusing the same call three times in a row is one row that says "3 times". */
const blockCache = new WeakMap<NoticePart, { n: number; last: NoticePart; item: TimelineItem }>();
function foldRepeatedBlocks(items: TimelineItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const first = items[i]!;
    if (first.kind !== 'notice' || !isHookBlockNotice(first.part)) continue;
    let j = i + 1;
    while (j < items.length) { const n = items[j]!; if (n.kind === 'notice' && sameBlock(first.part, n.part)) j++; else break; }
    if (j - i < 2) continue;
    const last = (items[j - 1] as Extract<TimelineItem, { kind: 'notice' }>).part;
    const hit = blockCache.get(first.part);
    const item = hit && hit.n === j - i && hit.last === last ? hit.item : { kind: 'notice' as const, id: first.id, part: first.part, repeat: j - i };
    blockCache.set(first.part, { n: j - i, last, item });
    items.splice(i, j - i, item);
  }
}

/** Identical risky Bypass lines (same title, kinds and command) are one line that says how many; tool steps between them do not break the run. */
function foldRepeatedBypass(items: TimelineItem[]): void {
  const ran = (i: TimelineItem): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice' && i.part.bypassRan !== undefined;
  const keyOf = (i: Extract<TimelineItem, { kind: 'notice' }>) => `${i.part.title}|${i.part.bypassRan!.kinds.join(',')}|${i.part.approval?.command ?? ''}`;
  for (let i = 0; i < items.length; i++) {
    const first = items[i]!;
    if (!ran(first)) continue;
    const same: number[] = [i];
    for (let j = i + 1; j < items.length; j++) {
      const n = items[j]!;
      if (n.kind !== 'notice') continue;
      if (ran(n) && keyOf(n) === keyOf(first)) same.push(j); else break;
    }
    if (same.length < 2) continue;
    for (let k = same.length - 1; k >= 1; k--) items.splice(same[k]!, 1);
    items[i] = { ...first, repeat: same.length };
  }
}

/**
 * ticket 1495: `/model fable` typed in the chat is ONE quiet line. The bubble, the CLI's own "Set model to `fable (…)`" and the app's
 * "Model changed to Fable 5.2 · Account" said the same thing three times. The app's line stays (it names the account); without it, the
 * CLI's line. A /model the CLI did not answer keeps its bubble.
 */
function foldModelCommands(items: TimelineItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const u = items[i]!;
    if (u.kind !== 'user' || u.queued || u.images.length > 0 || !CLI_MARKUP.modelCommand.test(u.text.trim())) continue;
    let out = -1;
    let sw = -1;
    for (let j = i + 1; j < items.length && items[j]!.kind !== 'user'; j++) {
      const it = items[j]!;
      if (it.kind !== 'notice' || it.group) continue;
      if (out < 0 && CLI_MARKUP.modelOutput.test(it.part.title)) out = j;
      else if (sw < 0 && it.part.title.startsWith(SWITCH_HEAD)) sw = j;
    }
    if (out < 0) continue;
    for (const k of (sw >= 0 ? [out, i] : [i]).sort((a, b) => b - a)) items.splice(k, 1);
    i -= 1;
  }
}

/** ticket 221: the app's own "Stopped by you" and the CLI's note for the same stop (after a read-back) are one row, not two. */
function dropRepeatedStops(items: TimelineItem[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const a = items[i]!; const b = items[i - 1]!;
    if (a.kind === 'notice' && a.part.kind === 'stopped' && b.kind === 'notice' && b.part.kind === 'stopped') items.splice(i - 1, 1);
  }
}

/** ticket 62: every task of the chat (subagents, background shells, monitors), newest first. */
export function chatTasks(messages: readonly Message[]): TaskPart[] {
  const out: TaskPart[] = [];
  for (let i = messages.length - 1; i >= 0; i--) for (const p of messages[i]!.parts) if (p.type === 'task') out.push(p);
  return out;
}

type ContextPart = Extract<Part, { type: 'context' }>;
interface ContextRead { ctx: ContextPart | null; updating: boolean }
const contextHit = new WeakMap<Message, { len: number; prev: Message | undefined; last: Message; read: ContextRead }>();
const usableContext = (p: Part): p is ContextPart => p.type === 'context' && Number.isFinite(p.usedTokens) && Number.isFinite(p.maxTokens) && Number.isFinite(p.percentage);
// ticket 1608: a fresh start of a coordinator chat ends the old conversation's window just as a compaction does: the old reading is dropped until the agent reports again.
const isCompactNotice = (p: Part): boolean => p.type === 'notice' && (p.kind === 'compact' || p.fresh !== undefined || p.cleared === true);
const hasContext = (m: Message | undefined): boolean => !!m && m.parts.some((p) => usableContext(p) || isCompactNotice(p));

/**
 * The one reading of how full the window is. A reading older than the newest compaction describes a window that no longer exists, so it is
 * dropped: `ctx` is null and `updating` is true until the CLI reports a reading after the compaction. Never the old figure, never 0.
 */
function contextRead(messages: readonly Message[]): ContextRead {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const hit = head ? contextHit.get(head) : undefined;
  // A streamed token replaces the last message. A context reading arrives on its own row.
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (!hasContext(hit.last) && !hasContext(last)))) {
    if (hit.last !== last) contextHit.set(head, { len, prev, last, read: hit.read });
    return hit.read;
  }
  let read: ContextRead = { ctx: null, updating: false };
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i]?.parts ?? [];
    // ticket 80: a reading without usable numbers is skipped (the meter shows the previous one).
    const c = parts.find(usableContext);
    if (c) { read = { ctx: c, updating: false }; break; }
    if (parts.some(isCompactNotice)) { read = { ctx: null, updating: true }; break; }
  }
  if (head && last) contextHit.set(head, { len, prev, last, read });
  return read;
}

/** ticket 62: the newest context-window reading, if any. Null right after a compaction, until the CLI reports again. */
export function latestContext(messages: readonly Message[]): ContextPart | null {
  return contextRead(messages).ctx;
}

/** True from a compaction until the first reading after it: every place says "updating" instead of a number. */
export function contextUpdating(messages: readonly Message[]): boolean {
  return contextRead(messages).updating;
}

const limitHit = new WeakMap<Message, { len: number; prev: Message | undefined; last: Message; notice: NoticePart | null }>();
const hasLimit = (m: Message | undefined): boolean => !!m && m.parts.some((p) => p.type === 'notice' && p.kind === 'limit');

/** ticket 62: the newest usage-limit state; the banner shows while it is a warning or a block that has not reset. */
export function latestLimit(messages: readonly Message[]): NoticePart | null {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const hit = head ? limitHit.get(head) : undefined;
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (!hasLimit(hit.last) && !hasLimit(last)))) {
    if (hit.last !== last) limitHit.set(head, { len, prev, last, notice: hit.notice });
    return hit.notice;
  }
  let notice: NoticePart | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const n = messages[i]?.parts.find((p): p is NoticePart => p.type === 'notice' && p.kind === 'limit');
    if (n) { notice = n; break; }
  }
  if (head && last) limitHit.set(head, { len, prev, last, notice });
  return notice;
}
