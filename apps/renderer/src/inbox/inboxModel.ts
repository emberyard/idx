import { formatAge } from '../lib/format';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import type { ChatResult } from '@idx/protocol/schemas';
import type { AttentionItem, ChatAgentProc, Permission, Project, ProjectCard, Session } from '../host/rpc';
import { runningChatAgents } from '../chat/chatAgents';
import { isToolApproval } from '../chat/liveStatus';
import { riskTier as commandTier } from '../approval/riskWord';
import { EDIT_TOOLS, parseQuestions, type Question, str } from '../chat/toolSteps';
import { toolSummary } from '../chat/tools';
import type { WaitingChat } from '../store/needsYou';
import { chatPhase, inboxGroup } from '@idx/protocol/chat-facts';
import { activityAt, byActivity, isQuickChat } from '../store/selectors';

/*
 * ticket 1163 Inbox (pure). What the page lists, from facts the window already holds: Needs you (the single list, store/needsYou.ts),
 * Working (the chat's own status), Done today (`session.results` since local midnight) and the two closed folds (Unsaved work, My tickets,
 * moved here from Home). The clock and the host's answers are passed in; nothing here reads the store or the network.
 */

/** A chat the Inbox may name: listed in the sidebar sense (not archived, not mid-Undo, not a shell) in a project that is not archived. */
export function listed(x: Session, f: { projects: Readonly<Record<string, Project>>; pendingArchive: Readonly<Record<string, unknown>> }): boolean {
  const p = f.projects[x.projectId];
  return !!p && !p.archived && !x.archived && !f.pendingArchive[x.id] && x.kind !== 'shell';
}

/** Local midnight before `now` (ms). */
export function startOfLocalDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** How many columns a main area of `width` CSS px holds; unknown (not measured yet) is treated as roomy. */
export function columnsFor(_width: number | null): 1 {
  return 1; // ticket 1183: one 960 px column at every width (Needs you, then Working, then Done today); three unequal columns left most of the page empty.
}

/* ── risk ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export type RiskTier = 'low' | 'medium' | 'high';

/**
 * The phone's tiers (phone-core `riskOf`): held, serious, or a delete / spend with no verdict is High; a verdict of safe is Low; caution, and
 * no verdict at all, is Medium (the older host rule).
 */
export function riskTier(p: Pick<Permission, 'risk' | 'held' | 'tool' | 'input' | 'judgeCwd' | 'judgeHome'>): RiskTier {
  return commandTier(p);
}
export const riskWord = (tier: RiskTier): string => PHONE_V2.copy.risk[tier];

/** The consequence in plain words: the judge's reason, or the Bypass held line (which counts as High). */
export function consequence(p: Pick<Permission, 'risk' | 'held'>): string | null {
  if (p.held) return BYPASS_HELD.copy.heldLine(p.held.reason);
  return p.risk?.reason ?? null;
}

/* ── what a waiting chat asks ───────────────────────────────────────────────────────────────────────────────── */

/**
 * - `tool`: a tool request with Allow / Deny (a shell command, an edit is `edit`)
 * - `question`: one question with one choice; the options are the buttons
 * - `questions`: several questions, a multi-select; opens the chat
 * - `plan`, `form`: open the chat
 * - `error`: the chat stopped with an error; `terminal`: waiting with no request (a prompt in the terminal)
 * - `loading`: waiting on a request that is not in the store yet (fetched; never shows Allow until it is there)
 */
export type NeedsKind = 'tool' | 'edit' | 'question' | 'questions' | 'plan' | 'form' | 'error' | 'quiet' | 'unsent' | 'terminal' | 'loading';

export const isQuestionRequest = (p: Pick<Permission, 'tool' | 'isQuestion'>): boolean => p.isQuestion === true || p.tool === 'AskUserQuestion';

/** `fetched`: chat ids whose pending request was already asked for (so an empty answer means a terminal prompt, not "still loading"). */
export function needsKind(w: Pick<WaitingChat, 'requests' | 'cause' | 'attention' | 'sessionId'>, fetched: ReadonlySet<string>): NeedsKind {
  const p = w.requests[0];
  if (p) {
    if (p.elicitation !== undefined) return 'form';
    if (p.tool === 'ExitPlanMode') return 'plan';
    if (isQuestionRequest(p)) {
      const qs = parseQuestions(p.input);
      return qs.length === 1 && !qs[0]!.multiSelect && qs[0]!.options.length > 0 ? 'question' : 'questions';
    }
    return EDIT_TOOLS.includes(p.tool) ? 'edit' : 'tool';
  }
  if (w.cause === 'error' || w.cause === 'quiet' || w.cause === 'unsent') return w.cause;
  return w.attention !== undefined && !fetched.has(w.sessionId) ? 'loading' : 'terminal';
}

export const singleQuestion = (p: Permission): Question | null => {
  const qs = parseQuestions(p.input);
  return qs.length === 1 && !qs[0]!.multiSelect ? qs[0]! : null;
};

const lineCount = (s: string): number => (s === '' ? 0 : s.split('\n').length);

/** `+a −b` for an edit request, from what the request carries (old and new text, or the whole new file). */
export function editStat(input: unknown): { file: string; add: number; del: number } | null {
  const file = str(input, 'file_path') ?? str(input, 'path') ?? str(input, 'notebook_path');
  if (!file) return null;
  const edits = Array.isArray((input as { edits?: unknown } | null)?.edits) ? ((input as { edits: unknown[] }).edits) : null;
  if (edits) {
    let add = 0; let del = 0;
    for (const e of edits) { add += lineCount(str(e, 'new_string') ?? ''); del += lineCount(str(e, 'old_string') ?? ''); }
    return { file, add, del };
  }
  const content = str(input, 'content');
  if (content !== null && content !== undefined) return { file, add: lineCount(content), del: 0 };
  return { file, add: lineCount(str(input, 'new_string') ?? ''), del: lineCount(str(input, 'old_string') ?? '') };
}

const base = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;

/** The text a tool row shows as "what it asks": the whole shell command, else the file of an edit, else the tool's own one-line summary. */
export function askText(p: Permission): string {
  if (p.tool === 'Bash') return str(p.input, 'command') ?? toolSummary(p.tool, p.input);
  if (EDIT_TOOLS.includes(p.tool)) {
    const e = editStat(p.input);
    if (e) return `${p.tool === 'Write' ? 'Write' : 'Edit'} ${base(e.file)}`;
  }
  const summary = toolSummary(p.tool, p.input).trim();
  return summary ? `${p.displayName ?? p.tool} ${summary}` : p.displayName ?? p.tool;
}

export const isTool = (p: Permission): boolean => isToolApproval(p);

/* ── text ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The first sentence of a written summary (ends at ". ", "? ", "! " or the end of the first line). */
export function firstSentence(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const line = t.split('\n')[0]!.trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(line);
  return (m ? m[1]! : line).slice(0, HOME_PAGE.summaryChars);
}

/* ── working ────────────────────────────────────────────────────────────────────────────────────────────────── */

/** `Session.turnStartedAt` is a host field that older hosts (and the renderer's types before it lands) do not carry. */
export const turnStartedAt = (x: Session): number | undefined => (x as Session & { turnStartedAt?: number }).turnStartedAt;

export interface WorkingRow {
  session: Session; projectId: string; /** When the running turn began (the host's field, else the last activity). */ startedAt: number; exact: boolean;
  /** ticket 1478: the programs this chat started on its own that still run (ticket 1399 scan), oldest first; empty when none. */
  agents: readonly ChatAgentProc[];
  /** ticket 1478: the chat's own turn is over and only its agents keep it working (no turn to stop, no turn silence to judge). */
  agentsOnly: boolean;
}

/**
 * Working: the shared phase (status working, or a send still queued), not waiting on you. Oldest started first, so a new one appends.
 * ticket 1478: a chat whose turn ended while programs it started still run (a detached lane, a job with a STATUS.log; ticket 1399) is
 * working too, the same rule `chatAttention` uses, so a lead chat never drops out of Working while its lanes run.
 */
export function workingRows(f: { sessions: Readonly<Record<string, Session>>; projects: Readonly<Record<string, Project>>; pendingArchive: Readonly<Record<string, unknown>>; waiting: ReadonlySet<string>; queued?: ReadonlySet<string>; agents?: Readonly<Record<string, readonly ChatAgentProc[]>>; /** ticket 1620: the chats the host calls Working (`work.countsByProject` workingChats: its own turn, or a helper, Worker or job alive in it): the same list the project cards count. */ hostWorking?: ReadonlySet<string> }): WorkingRow[] {
  const out: WorkingRow[] = [];
  for (const x of Object.values(f.sessions)) {
    if (f.waiting.has(x.id) || !listed(x, f)) continue;
    const agents = runningChatAgents(f.agents?.[x.id] ?? []).sort((a, b) => a.startedAt - b.startedAt);
    const own = inboxGroup(chatPhase({ status: x.status, queued: f.queued?.has(x.id) === true })) === 'working';
    const hosted = f.hostWorking?.has(x.id) === true;
    if (!own && agents.length === 0 && !hosted) continue;
    if (own) { const t = turnStartedAt(x); out.push({ session: x, projectId: x.projectId, startedAt: t ?? activityAt(x), exact: t !== undefined, agents, agentsOnly: false }); }
    else out.push({ session: x, projectId: x.projectId, startedAt: agents[0]?.startedAt ?? activityAt(x), exact: agents.length > 0, agents, agentsOnly: true });
  }
  return out.sort((a, b) => a.startedAt - b.startedAt || a.session.id.localeCompare(b.session.id));
}

/** Minutes of silence worth showing; null while the chat has said something lately or never (no clock to read). */
export function quietMs(lastSignalAt: number | undefined, now: number): number | null {
  if (lastSignalAt === undefined) return null;
  const q = Math.max(0, now - lastSignalAt);
  return q >= HOME_PAGE.quietAfterMs ? q : null;
}

const hasQueued = new WeakMap<readonly unknown[], boolean>();
/**
 * ticket 1960: the chats with a message waiting to go, sorted. Each list is looked through once, so a streamed word in one chat
 * does not rescan the others (select it with `useShallow`).
 */
export function queuedChatIds(messages: Readonly<Record<string, readonly { queued?: boolean | undefined; paused?: unknown }[]>>): string[] {
  const ids: string[] = [];
  for (const [id, list] of Object.entries(messages)) {
    let has = hasQueued.get(list);
    if (has === undefined) { has = list.some((m) => m.queued === true && !m.paused); hasQueued.set(list, has); }
    if (has) ids.push(id);
  }
  return ids.sort();
}

/* ── done today ─────────────────────────────────────────────────────────────────────────────────────────────── */

export interface DoneRow { result: ChatResult; session: Session; projectId: string; unread: boolean }

/** Done today: newest first, one row per chat. Failed and still-working (including a queued send) stay out, and so does a chat an older build put away or parked (until the move to Archive takes it). */
export function doneRows(results: readonly ChatResult[], f: { sessions: Readonly<Record<string, Session>>; projects: Readonly<Record<string, Project>>; pendingArchive: Readonly<Record<string, unknown>>; attention: readonly AttentionItem[]; busy: ReadonlySet<string>; queued?: ReadonlySet<string>; away?: ReadonlySet<string> }): DoneRow[] {
  const unread = new Set(f.attention.filter((a) => a.kind === 'done' && !a.seen).map((a) => a.sessionId));
  const seen = new Set<string>();
  const out: DoneRow[] = [];
  for (const r of [...results].sort((a, b) => b.finishedAt - a.finishedAt)) {
    const x = f.sessions[r.sessionId];
    if (!x || !listed(x, f) || f.busy.has(x.id) || f.away?.has(x.id) || seen.has(x.id)) continue;
    const phase = chatPhase({ status: x.status, queued: f.queued?.has(x.id) === true, outcome: r.outcome === 'failed' ? 'failed' : r.outcome === 'done' ? 'done' : null });
    if (inboxGroup(phase) !== 'done') continue;
    seen.add(x.id);
    out.push({ result: r, session: x, projectId: x.projectId, unread: unread.has(x.id) });
  }
  return out;
}

/* ── folds: unsaved work, tickets (moved from Home) ─────────────────────────────────────────────────────────── */

export interface UnsavedRow { projectId: string; card: ProjectCard }
export type TicketState = 'needs_you' | 'running' | 'new_reply' | 'quiet';
export interface TicketRow { key: string; chats: Session[]; newest: Session; state: TicketState; at: number }

/** Unsaved work in old folders: Quiet or Dormant projects whose card says something exists only here. Oldest activity first. */
export function unsavedRows(f: { cards: Readonly<Record<string, ProjectCard>>; projects: Readonly<Record<string, Project>> }): UnsavedRow[] {
  return Object.values(f.cards)
    .filter((c) => c.unsaved && c.state !== 'active' && !c.folderMissing && f.projects[c.projectId] && !f.projects[c.projectId]!.archived && !isQuickChat(f.projects[c.projectId]))
    .sort((a, b) => (a.lastActivityAt ?? 0) - (b.lastActivityAt ?? 0) || a.projectId.localeCompare(b.projectId))
    .map((card): UnsavedRow => ({ projectId: card.projectId, card }));
}

const RANK: Readonly<Record<TicketState, number>> = { needs_you: 3, running: 2, new_reply: 1, quiet: 0 };

/** My tickets: every ticket the chats name, newest activity first; each with its chats and the loudest state among them. */
export function ticketRows(chats: readonly Session[], f: { waiting: ReadonlySet<string>; attention: readonly AttentionItem[]; now: number }): TicketRow[] {
  const unread = new Set(f.attention.filter((a) => a.kind === 'done' && !a.seen).map((a) => a.sessionId));
  const by = new Map<string, Session[]>();
  for (const x of chats) {
    const key = x.labels?.ticket;
    if (!key || f.now - activityAt(x) > HOME_PAGE.ticketWindowMs) continue;
    (by.get(key) ?? by.set(key, []).get(key)!).push(x);
  }
  const out: TicketRow[] = [];
  for (const [key, list] of by) {
    list.sort(byActivity);
    const state = list.reduce<TicketState>((best, x) => {
      const s: TicketState = f.waiting.has(x.id) ? 'needs_you' : x.status === 'working' ? 'running' : unread.has(x.id) ? 'new_reply' : 'quiet';
      return RANK[s] > RANK[best] ? s : best;
    }, 'quiet');
    out.push({ key, chats: list, newest: list[0]!, state, at: activityAt(list[0]!) });
  }
  return out.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

/* ── the keyboard order across columns ──────────────────────────────────────────────────────────────────────── */

/** Rows in reading order, top to bottom across the columns: Needs you, Working, Done today. J / K walk this list. */
export function walkOrder(needs: readonly string[], review: readonly string[], working: readonly string[], done: readonly string[]): string[] {
  return [...needs.map((id) => `n:${id}`), ...review.map((id) => `d:${id}`), ...working.map((id) => `w:${id}`), ...done.map((id) => `d:${id}`)];
}

/**
 * ticket 1259: the one order of Needs you, used by the Inbox and the sidebar's Needs you group alike. By urgency (a dangerous request first, then one
 * that needs care, then questions, plans and forms, then low-risk requests that "Allow all safe" can clear at once, then failed chats), then by age (the one
 * that has waited longest first). `fetched` is the Inbox's set of chats whose request was asked for; the sidebar passes none.
 */
export function byUrgency<T extends { waiting: Parameters<typeof needsKind>[0]; since: number; sessionId: string }>(list: readonly T[], fetched: ReadonlySet<string> = new Set()): T[] {
  const rank = (e: T): number => {
    const k = needsKind(e.waiting, fetched);
    const r = e.waiting.requests[0];
    if (r && (k === 'tool' || k === 'edit')) { const t = riskTier(r); return t === 'high' ? 0 : t === 'medium' ? 1 : 3; }
    return k === 'error' ? 4 : 2;
  };
  return list.map((e) => ({ e, r: rank(e) })).sort((a, b) => a.r - b.r || a.e.since - b.e.since || a.e.sessionId.localeCompare(b.e.sessionId)).map((x) => x.e);
}

/* ── ticket 1602: the one-line words of the Home list ───────────────────────────────────────────────────────────── */

/**
 * What a waiting chat asks, in one line, from the request the store holds (never a model, never the chat text). A tool says its command or file,
 * a question its first question, and the rest say what kind of wait it is. Words are `HOME_PAGE.copy.list`.
 */
export function needsAsk(w: Pick<WaitingChat, 'requests' | 'cause' | 'attention' | 'sessionId' | 'since'>, kind: NeedsKind, stated: string | null): string {
  const L = HOME_PAGE.copy.list;
  const p = w.requests[0];
  if (p && (kind === 'tool' || kind === 'edit')) return askText(p).split('\n')[0]!.slice(0, HOME_PAGE.summaryChars);
  if (p && kind === 'question') return singleQuestion(p)?.question ?? L.askQuestions;
  if (p && kind === 'questions') return parseQuestions(p.input)[0]?.question ?? L.askQuestions;
  if (kind === 'plan') return L.askPlan;
  if (kind === 'form') return p?.title ?? p?.elicitation?.message ?? L.askForm;
  if (kind === 'loading') return L.askLoading;
  if (kind === 'quiet') return WORK_COLUMN.copy.stall.silent(formatAge(Math.max(0, Date.now() - w.since)));
  if (kind === 'unsent') return WORK_COLUMN.copy.stall.unsent;
  if (kind === 'error') return stated && stated.trim() !== '' ? stated : L.askFailed;
  return stated && stated.trim() !== '' ? stated : L.askTerminal;
}

/** ticket 2019: an answer that opens with a bare "Done." says nothing a finished row does not: the row starts at what follows it. */
const BARE_DONE = /^\s*(?:all )?done\s*(?:[.!]+(?=\s|$)|$)\s*/i;

/** The finished line: the first sentence of the written answer, else the plain "no written answer"; nothing when all it said was "Done.". */
export function finishedLine(r: Pick<ChatResult, 'spokenSummary' | 'outcome'>): string {
  const said = firstSentence(r.spokenSummary?.replace(BARE_DONE, ''));
  if (said) return said;
  return r.outcome === 'failed' ? HOME_PAGE.copy.failedLine : r.spokenSummary?.trim() ? '' : HOME_PAGE.copy.list.noSummary;
}
