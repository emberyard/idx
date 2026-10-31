import { CHAT_LABELS, CHAT_MEMORY, RECAP, type ChatMemoryKind } from '@idx/protocol/config';
import { chatChecklist } from '@idx/protocol/checklist';
import type { ChatLabels, ContextDetail, ContextSource, Message, Permission, Session } from '@idx/protocol/schemas';
import { relativePath } from '../sessions/chat-labels.js';

/*
 * IDX-460 A1: what IDX knows about a chat, read ONLY from rows the host already stores (messages and their parts, approvals,
 * the IDX-702 labels). Pure: the same rows always give the same entries; no model, no network, no disk, no clock.
 * Every fact carries its source (the message, tool call or approval it was read from, with the message to jump to); a fact
 * that has no source is not produced. Text is quoted verbatim (cut at a code point), never paraphrased.
 *
 * Every CLI's driver writes the same Claude-shaped parts (Gemini, Grok and Cursor map their shell tool to `Bash` with
 * `input.command` and their checklist to `TodoWrite`), so one set of rules reads all of them.
 */

export interface Observed {
  /** Stable per chat: the same fact read again has the same key (the rebuild is idempotent). */
  key: string;
  kind: ChatMemoryKind;
  text: string;
  detail?: ContextDetail | undefined;
  source: ContextSource;
}

export interface ExtractInput {
  session: Pick<Session, 'id' | 'kind' | 'title' | 'status' | 'model' | 'lastEventAt'> & { labels?: ChatLabels | undefined };
  /** Oldest first. Sub-agent rows (`parentToolUseId`) are read for files only. */
  messages: readonly Message[];
  permissions: readonly Permission[];
  /** The chat's folder as named and as resolved, for relative file paths. */
  root: readonly string[];
}

/** Cut at `n` code points (never in the middle of a character). */
export function cut(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length <= n ? s : `${cps.slice(0, n - 1).join('')}…`;
}
/** The last `n` code points, with a leading ellipsis when cut. */
function tail(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length <= n ? s : `…${cps.slice(cps.length - n + 1).join('')}`;
}
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const firstLine = (s: string): string => oneLine(s.split('\n').find((l) => l.trim() !== '') ?? '');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();

const TICKET_STOP = new Set(CHAT_LABELS.notTickets);
/** Every ticket key in a text, in order (look-alikes such as UTF-8 left out). */
export function ticketsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(CHAT_LABELS.ticketSource, 'g'))) {
    if (TICKET_STOP.has(m[1]!)) continue;
    const k = `${m[1]}-${m[2]}`;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/** A message is an ask worth keeping as a goal: the person's own words, not "ok", not a slash command. */
export function isGoalText(text: string): boolean {
  const t = text.trim();
  return t !== '' && !t.startsWith('/') && !CHAT_MEMORY.trivialAsk.test(t);
}

function describeTool(tool: string, input: unknown): string {
  const i = isObj(input) ? input : {};
  const s = (k: string): string | undefined => (typeof i[k] === 'string' && i[k] !== '' ? (i[k] as string) : undefined);
  const what = s('command') ?? s('file_path') ?? s('path') ?? s('url') ?? s('title') ?? s('description');
  return cut(oneLine(what ? `${tool} ${what}` : tool), CHAT_MEMORY.lineChars);
}

const fromMessage = (m: Message, kind: ContextSource['kind'] = 'message', id: string = m.id): ContextSource => ({ kind, id, messageId: m.id, role: m.role, ts: m.ts });

export function extractChatContext(input: ExtractInput): Observed[] {
  const { session, messages, permissions } = input;
  const main = messages.filter((m) => m.parentToolUseId === undefined);
  const out: Observed[] = [];
  const add = (o: Observed): void => { if (o.text.trim() !== '') out.push({ ...o, text: o.text.trim() }); };

  // Tool calls and their results, by tool call id.
  const uses = new Map<string, { m: Message; name: string; input: unknown }>();
  const results = new Map<string, { m: Message; isError: boolean; output: string }>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'tool_use') uses.set(p.id, { m, name: p.name, input: p.input });
      else if (p.type === 'tool_result') results.set(p.id, { m, isError: p.isError, output: p.output });
    }
  }

  // Goals: the person's first real ask, and the latest one when the chat moved on. Verbatim.
  const asks = main.filter((m) => m.role === 'user' && isGoalText(textOf(m)));
  const goalMsgs = asks.length === 0 ? [] : asks.length === 1 ? [asks[0]!] : [asks[0]!, asks[asks.length - 1]!];
  for (const m of goalMsgs) add({ key: `goal:${m.id}`, kind: 'goal', text: cut(textOf(m), CHAT_MEMORY.textMaxChars), source: fromMessage(m) });

  // Decisions: approvals the person answered (never a cancelled one, never a question or a form: their answers are not stored here).
  for (const p of permissions) {
    if (!p.resolvedAs || p.resolvedAs === 'cancelled' || p.isQuestion || p.elicitation) continue;
    const use = p.toolUseId ? uses.get(p.toolUseId) : undefined;
    const isPlan = CHAT_MEMORY.planTools.includes(p.tool);
    const allowed = p.resolvedAs !== 'deny';
    const plan = isPlan && isObj(p.input) && typeof p.input.plan === 'string' ? firstLine(p.input.plan) : '';
    const text = isPlan
      ? [allowed ? CHAT_MEMORY.copy.planAccepted : CHAT_MEMORY.copy.planRejected, plan].filter(Boolean).join(': ')
      : (p.resolvedAs === 'always' ? CHAT_MEMORY.copy.decisionAlways : allowed ? CHAT_MEMORY.copy.decisionAllowed : CHAT_MEMORY.copy.decisionDenied)(describeTool(p.tool, p.input));
    add({
      key: `decision:${p.id}`, kind: 'decision', text: cut(text, CHAT_MEMORY.textMaxChars), detail: { status: p.resolvedAs },
      source: { kind: 'permission', id: p.id, ...(use ? { messageId: use.m.id, role: use.m.role } : {}), ts: p.ts },
    });
  }

  // Open items: the agent's checklist (not done), tasks still running, approvals or questions waiting, a failed last step, a limit.
  const list = chatChecklist(main);
  let listSource: Message | undefined;
  for (const m of main) for (const p of m.parts) if (p.type === 'tool_use' && ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].includes(p.name) && results.get(p.id)?.isError !== true) listSource = m;
  if (listSource) {
    for (const item of list.items) {
      if (item.status === 'completed' || item.status === 'cancelled') continue;
      add({ key: `open:todo:${item.id}`, kind: 'open', text: cut(item.text, CHAT_MEMORY.textMaxChars), detail: { status: item.status }, source: fromMessage(listSource, 'tool') });
    }
  }
  for (const m of main) {
    for (const p of m.parts) {
      if (p.type === 'task' && p.status === 'running') add({ key: `open:task:${p.taskId}`, kind: 'open', text: CHAT_MEMORY.copy.openRunning(cut(oneLine(p.description), CHAT_MEMORY.lineChars)), detail: { status: 'running' }, source: fromMessage(m) });
    }
  }
  for (const p of permissions) {
    if (p.resolvedAs) continue;
    const use = p.toolUseId ? uses.get(p.toolUseId) : undefined;
    const what = p.isQuestion && isObj(p.input) && Array.isArray(p.input.questions) && isObj(p.input.questions[0]) && typeof p.input.questions[0].question === 'string'
      ? oneLine(p.input.questions[0].question) : p.title ?? describeTool(p.tool, p.input);
    add({
      key: `open:perm:${p.id}`, kind: 'open', text: cut((p.isQuestion ? CHAT_MEMORY.copy.openQuestion : CHAT_MEMORY.copy.openApproval)(what), CHAT_MEMORY.textMaxChars),
      detail: { status: 'waiting' }, source: { kind: 'permission', id: p.id, ...(use ? { messageId: use.m.id, role: use.m.role } : {}), ts: p.ts },
    });
  }
  // The newest turn (after the person's last message): its last tool result failed, or the CLI said a limit was reached.
  const lastUserIdx = main.map((m) => m.role).lastIndexOf('user');
  const turn = main.slice(lastUserIdx + 1);
  let lastResult: { id: string; m: Message; isError: boolean; output: string } | undefined;
  let limit: { m: Message; title: string } | undefined;
  for (const m of turn) {
    for (const p of m.parts) {
      if (p.type === 'tool_result') lastResult = { id: p.id, m, isError: p.isError, output: p.output };
      if (p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected') limit = { m, title: p.title };
    }
  }
  if (lastResult?.isError) {
    const use = uses.get(lastResult.id);
    add({
      key: `open:error:${lastResult.id}`, kind: 'open', text: cut(CHAT_MEMORY.copy.openError(firstLine(lastResult.output) || describeTool(use?.name ?? 'Tool', use?.input)), CHAT_MEMORY.textMaxChars),
      detail: { status: 'error' }, source: { kind: 'tool', id: lastResult.id, messageId: (use?.m ?? lastResult.m).id, role: (use?.m ?? lastResult.m).role, ts: lastResult.m.ts },
    });
  }
  if (limit) add({ key: `open:limit:${limit.m.id}`, kind: 'open', text: cut(CHAT_MEMORY.copy.openLimit(oneLine(limit.title)), CHAT_MEMORY.textMaxChars), detail: { status: 'limit' }, source: fromMessage(limit.m) });

  // Files touched: every files_changed report (sub-agents included), summed per path; the source is the newest report.
  const files = new Map<string, { add: number; del: number; m: Message }>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'files_changed') continue;
      for (const f of p.files) {
        const was = files.get(f.path);
        files.set(f.path, { add: (was?.add ?? 0) + f.add, del: (was?.del ?? 0) + f.del, m });
      }
    }
  }
  for (const [path, f] of files) {
    const rel = relativePath(path, input.root);
    add({ key: `file:${path}`, kind: 'file', text: cut(rel, CHAT_MEMORY.textMaxChars), detail: { path, add: f.add, del: f.del }, source: fromMessage(f.m) });
  }

  // Commands worth remembering (git writes, PRs, tests, builds) with the outcome IDX recorded.
  for (const [id, u] of uses) {
    if (u.m.parentToolUseId !== undefined || u.name !== 'Bash' || !isObj(u.input) || typeof u.input.command !== 'string') continue;
    const command = u.input.command;
    if (!CHAT_MEMORY.notableCommand.test(command)) continue;
    const r = results.get(id);
    const outcome = r === undefined ? 'none' : r.isError ? 'failed' : 'ok';
    add({ key: `command:${id}`, kind: 'command', text: cut(firstLine(command), CHAT_MEMORY.lineChars), detail: { outcome }, source: { kind: 'tool', id, messageId: u.m.id, role: u.m.role, ts: u.m.ts } });
  }

  // Tickets and pull requests named in the chat's text or tool output; the branch from the IDX-702 label (git).
  const seenTicket = new Set<string>();
  const seenPr = new Set<string>();
  for (const m of main) {
    const said: string[] = [];
    const texts: string[] = [];
    for (const p of m.parts) {
      if (p.type === 'text') { said.push(p.text); texts.push(p.text); }
      else if (p.type === 'tool_result') texts.push(p.output);
      else if (p.type === 'tool_use' && isObj(p.input) && typeof p.input.command === 'string') texts.push(p.input.command);
    }
    const all = texts.join('\n');
    if (m.role === 'user' || m.role === 'assistant') {
      for (const k of ticketsIn(said.join('\n'))) {
        if (seenTicket.has(k)) continue;
        seenTicket.add(k);
        add({ key: `link:ticket:${k}`, kind: 'link', text: CHAT_MEMORY.copy.ticket(k), source: fromMessage(m) });
      }
    }
    for (const hit of all.matchAll(new RegExp(RECAP.prPattern.source, 'g'))) {
      const url = hit[0];
      if (seenPr.has(url)) continue;
      seenPr.add(url);
      add({ key: `link:pr:${url}`, kind: 'link', text: CHAT_MEMORY.copy.pr(url), detail: { url }, source: fromMessage(m) });
    }
  }
  // A ticket only the title or branch names (IDX-702 label): sourced to that label, never invented.
  const labelTicket = session.labels?.ticket;
  if (labelTicket && !seenTicket.has(labelTicket)) add({ key: `link:ticket:${labelTicket}`, kind: 'link', text: CHAT_MEMORY.copy.ticket(labelTicket), source: { kind: 'label', id: 'ticket', ts: session.lastEventAt } });
  const branch = session.labels?.branch;
  if (branch) add({ key: 'link:branch', kind: 'link', text: CHAT_MEMORY.copy.branch(branch), source: { kind: 'label', id: 'branch', ts: session.lastEventAt } });

  // Last state: the tail of the newest reply with text, verbatim; the chat's status, CLI and model beside it.
  const reply = [...main].reverse().find((m) => m.role === 'assistant' && textOf(m) !== '');
  if (reply) {
    add({
      key: `state:${reply.id}`, kind: 'state', text: tail(textOf(reply), CHAT_MEMORY.stateChars),
      detail: { status: CHAT_MEMORY.copy.stateLine(session.status, session.kind, session.model) }, source: fromMessage(reply),
    });
  }

  // Caps per kind: the newest are kept.
  const byKind = new Map<string, Observed[]>();
  for (const o of out) byKind.set(o.kind, [...(byKind.get(o.kind) ?? []), o]);
  const capped: Observed[] = [];
  for (const k of CHAT_MEMORY.kinds) {
    const list2 = (byKind.get(k) ?? []).sort((a, b) => a.source.ts - b.source.ts);
    const max = CHAT_MEMORY.max[k] ?? list2.length;
    capped.push(...(k === 'goal' ? list2.slice(0, max) : list2.slice(-max)));
  }
  return capped;
}
