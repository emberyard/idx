import { quietGoal } from '@idx/protocol/config-goal';
import { plainFailure } from '@idx/protocol/config-plain-failure';
import { ACP_TURN, BACKGROUND_JOBS, INTERRUPT, PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import type { Message } from '@idx/protocol/schemas';
import { stepTitle } from './steps.ts';
import type { ToolCardData } from './chatv2.ts';
import { agentNoteOf, reviewCommentsOf, type PhoneReviewComment } from './ship.ts';
import { turnDidWork, turnPrompt } from '@idx/protocol/passing-retry';

/** IDX-807: pure chat behaviour shared by the native screens (scroll, folds, errors, model names, the send queue). */

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2;

/** Pixels between the reader and the end of the thread. Negative means the list is shorter than the screen. */
export function pxFromEnd(contentHeight: number, viewHeight: number, offsetY: number): number {
  return contentHeight - viewHeight - offsetY;
}

/** Follow new output only when the reader is already near the end. */
export function sticksToEnd(pxFromBottom: number, threshold: number = C.followPx): boolean {
  return pxFromBottom <= threshold;
}

export type RowPiece =
  | { kind: 'prose'; key: string; text: string }
  | { kind: 'fold'; key: string; cards: ToolCardData[]; label: string }
  | { kind: 'card'; key: string; card: ToolCardData }
  | { kind: 'note'; key: string; text: string; tone: 'muted' | 'warning' | 'error'; stopped?: true; /** Ticket 1899: what a turn's summary notes count. */ worked?: number; files?: number; /** The turn's summary message, when the Mac kept its changes (`session.diff`). */ diffOf?: string; /** Ticket 2039: a helper's row. */ helper?: true }
  /** IDX-1113: a picture in the chat, asked of the Mac by message and position (`session.image`). `name` is the fallback line for a Mac that cannot serve it. */
  | { kind: 'picture'; key: string; messageId: string; index: number; name: string };

/** "Ran 2 commands, edited 1 file · Done". Consecutive same verbs add up. While the turn still runs it says no "Done": only the steps. */
export function foldLabel(cards: readonly { name: string }[], turnRunning = false): string {
  const groups: Array<{ verb: string; n: number; one: string; many: string }> = [];
  for (const card of cards) {
    const spec = C.foldKinds[card.name] ?? { verb: card.name, one: 'step', many: 'steps' };
    const last = groups.at(-1);
    if (last && last.verb === spec.verb && last.one === spec.one) last.n += 1;
    else groups.push({ verb: spec.verb, one: spec.one, many: spec.many, n: 1 });
  }
  const bits = groups.map((g, i) => {
    const verb = i === 0 ? g.verb : g.verb.toLowerCase();
    return `${verb} ${g.n} ${g.n === 1 ? g.one : g.many}`;
  });
  return turnRunning ? bits.join(', ') : `${bits.join(', ')} · ${C.copy.done}`;
}

/** One assistant message as rows: a run of finished tools becomes one line; a running or failed step stays on its own. */
export function piecesOf(messageId: string, parts: Message['parts'], cards: ReadonlyMap<string, ToolCardData>, turnRunning = false): RowPiece[] {
  const out: RowPiece[] = [];
  let images = 0;
  let pending: ToolCardData[] = [];
  let n = 0;
  const flush = () => {
    if (pending.length >= C.foldMin) out.push({ kind: 'fold', key: `${messageId}:fold:${n}`, cards: pending, label: foldLabel(pending, turnRunning) });
    else for (const card of pending) out.push({ kind: 'card', key: `${messageId}:card:${card.id}`, card });
    if (pending.length > 0) n += 1;
    pending = [];
  };
  for (const p of parts) {
    if (p.type === 'tool_use') {
      const card = cards.get(p.id);
      if (!card) continue;
      if (card.state === 'done') pending.push(card);
      else { flush(); out.push({ kind: 'card', key: `${messageId}:card:${card.id}`, card }); }
      continue;
    }
    flush();
    if (p.type === 'text' && p.text.trim()) out.push({ kind: 'prose', key: `${messageId}:t:${n++}`, text: p.text.trim() });
    else if (p.type === 'files_changed') out.push({ kind: 'note', key: `${messageId}:f:${n++}`, text: A.changedFiles(p.files.length), tone: 'muted', files: p.files.length, ...(p.diff === true ? { diffOf: messageId } : {}) });
    else if (p.type === 'worked') out.push({ kind: 'note', key: `${messageId}:w:${n++}`, text: A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount), tone: 'muted', worked: Math.round(p.durationMs / UNITS.secondMs) });
    else if (p.type === 'notice' && !quietGoal(p)) {
      const stopped = p.kind === 'stopped';
      out.push({ kind: 'note', key: `${messageId}:n:${n++}`, text: stopped ? `${p.title} · ${INTERRUPT.copy.stoppedDetail}` : p.title, tone: p.tone === 'error' ? 'error' : p.tone === 'warning' && !stopped ? 'warning' : 'muted', ...(stopped ? { stopped: true as const } : {}) });
    }
    // IDX-1529: a sub-agent or background job row (the iPhone dropped these; the desktop and the web phone show them).
    // Only when its starting call is not already a card on screen (the Agent card names it then), so nothing shows twice.
    else if (p.type === 'task' && !(p.toolUseId && cards.has(p.toolUseId))) out.push({ kind: 'note', key: `${messageId}:k:${n++}`, text: taskLabel(p), tone: 'muted', ...(isCommandTask(p.taskType) ? {} : { helper: true as const }) });
    else if (p.type === 'image') out.push({ kind: 'picture', key: `${messageId}:i:${n++}`, messageId, index: images++, name: baseName(p.path) });
  }
  flush();
  return out;
}

/** A background command or a watch, not a helper. */
export const isCommandTask = (taskType: string): boolean => taskType === 'local_bash' || taskType === 'monitor' || taskType === BACKGROUND_JOBS.taskType;

/**
 * IDX-1529 (desktop IDX-1515): the name of a sub-agent or background job row: what it was for, else its description, else its agent
 * type; never a raw task type ("local_bash") or an empty row: then the desktop's "Background job".
 */
export function taskLabel(p: { purpose?: string | undefined; description?: string | undefined; subagentType?: string | undefined }): string {
  for (const v of [p.purpose, p.description, p.subagentType]) if (v && v.trim()) return v.trim();
  return CHAT_AGENTS.copy.jobFallback;
}

const baseName = (path: string): string => path.split(/[\\/]/).pop() || path;

export type ThreadItem =
  | { key: string; kind: 'user'; text: string; /** IDX-1166: line comments this message carries, and the note put in front of it after a revert. */ comments?: { label: string; items: readonly PhoneReviewComment[] }; agentNote?: { label: string; note: string }; files?: readonly { name: string; mark?: string }[]; /** IDX-1113: the pictures the message carries, shown from the Mac's preview. */ pictures?: readonly { index: number; name: string }[]; note?: string; noteTone?: 'info' | 'warning' | 'error'; held?: true; /** Still waiting to send. Painted after the live step. */ queued?: true; /** ticket 1956: who holds it while it waits. */ heldBy?: 'cli' | 'host'; /** ticket 1878: never read; stays in its place with its actions. */ paused?: { reason: string; resumeAt?: number | undefined } }
  | { key: string; kind: 'agent'; pieces: RowPiece[] }
  | { key: string; kind: 'stream'; text: string }
  | { key: string; kind: 'working' };

/** Continue belongs on the last row, and only when that row is the stop. A later prompt, stream, or spinner means the stop is history. */
export function continuePieceKey(items: readonly ThreadItem[], ready: boolean): string | null {
  if (!ready) return null;
  const last = items.at(-1);
  if (!last || last.kind !== 'agent') return null;
  for (let i = last.pieces.length - 1; i >= 0; i--) {
    const p = last.pieces[i]!;
    if (p.kind === 'note' && p.stopped) return p.key;
    if (p.kind !== 'note') return null;
  }
  return null;
}

/**
 * The chat itself: what a helper (sub-agent) said and did is not the main chat's words (ticket 1920). Each helper stands in the thread as
 * the step that started it, with its state and result.
 */
export const mainRows = <M extends Pick<Message, 'parentToolUseId'>>(messages: readonly M[]): M[] => messages.filter((m) => m.parentToolUseId === undefined);

/** Ticket 1961: what Retry sends again: the person's newest message that the agent was given. A queued or paused one still waits to be sent. */
export const lastSentByPerson = <M extends Pick<Message, 'role' | 'queued' | 'paused' | 'parentToolUseId'>>(messages: readonly M[]): M | undefined =>
  mainRows(messages).findLast((m) => m.role === 'user' && !m.queued && !m.paused);

/** The rows a virtualised thread paints. Tool-result messages are skipped (they live on the step). */
const userRow = new WeakMap<Message, ThreadItem>();
const agentRow = new WeakMap<Message, { sig: string; item: ThreadItem }>();

/** Tool cards live on a later message, so an unchanged assistant row is keyed by those cards' state, not by the cards map. */
function cardSig(parts: Message['parts'], cards: ReadonlyMap<string, ToolCardData>): string {
  let sig = '';
  for (const p of parts) {
    if (p.type !== 'tool_use') continue;
    const c = cards.get(p.id);
    sig += c ? `${c.state}\0${c.output.length}\0` : '?\0';
  }
  return sig;
}

export function threadItems(messages: readonly Message[], cards: ReadonlyMap<string, ToolCardData>, streaming: readonly string[], working: boolean): ThreadItem[] {
  const items: ThreadItem[] = [];
  // The turn that is still running is the last agent message; its folds do not say "Done" yet.
  const runningMsg = working ? [...messages].reverse().find((x) => x.role !== 'tool' && x.role !== 'user') : undefined;
  for (const m of messages) {
    if (m.role === 'tool') continue;
    if (m.role === 'user') {
      const cached = userRow.get(m);
      if (cached) { items.push(cached); continue; }
      // A picture the phone cannot show yet still says it is there (it used to vanish from the thread).
      const warning = m.parts.find((p) => p.type === 'notice' && p.kind === 'info' && p.tone === 'warning');
      const note = warning ?? m.parts.find((p) => p.type === 'notice' && p.kind === 'info');
      const held = warning !== undefined && m.parts.some((p) => p.type === 'image');
      const text = m.parts.flatMap((p) => {
        if (p.type === 'text') return [p.text];
        return [];
      }).join('\n').trim();
      let at = 0;
      const pictures = held ? [] : m.parts.flatMap((p) => (p.type === 'image' ? [{ index: at++, name: baseName(p.path) }] : []));
      const files = held ? m.parts.flatMap((p) => (p.type === 'image' ? [{ name: baseName(p.path), mark: ACP_TURN.pictureMark }] : [])) : [];
      const comments = reviewCommentsOf(m);
      const agentNote = agentNoteOf(m);
      if (text || files.length > 0 || pictures.length > 0 || note?.type === 'notice' || agentNote) {
        const item: ThreadItem = { key: m.id, kind: 'user', text, ...(comments ? { comments } : {}), ...(agentNote ? { agentNote } : {}), ...(files.length > 0 ? { files } : {}), ...(pictures.length > 0 ? { pictures } : {}), ...(note?.type === 'notice' ? { note: note.title, ...(note.tone ? { noteTone: note.tone } : {}) } : {}), ...(held ? { held: true as const } : {}), ...(m.queued ? { queued: true as const, ...(m.heldBy ? { heldBy: m.heldBy } : {}) } : {}), ...(m.paused ? { paused: m.paused } : {}) };
        userRow.set(m, item);
        items.push(item);
      }
      continue;
    }
    const turnRunning = m === runningMsg;
    const sig = `${cardSig(m.parts, cards)}${turnRunning ? '~running' : ''}`;
    const hit = agentRow.get(m);
    if (hit && hit.sig === sig) { items.push(hit.item); continue; }
    const pieces = piecesOf(m.id, m.parts, cards, turnRunning);
    if (pieces.length > 0) {
      const item: ThreadItem = { key: m.id, kind: 'agent', pieces };
      agentRow.set(m, { sig, item });
      items.push(item);
    }
  }
  streaming.forEach((text, i) => { if (text.trim()) items.push({ key: `stream:${i}`, kind: 'stream', text }); });
  if (working && streaming.every((t) => !t.trim())) items.push({ key: 'working', kind: 'working' });
  return items;
}

/**
 * Ticket 1899: the thread as small rows. One agent turn is many messages (a text, some steps, a text, ...); as one tall row each, a long
 * answer mounted all at once and its steps were several lines. Here every piece is its own row, the steps between two texts are ONE quiet
 * line whichever messages they came in, and a turn ends with one line that says how long it worked and how many files it changed.
 */
export type ChatRow =
  | { key: string; kind: 'user'; item: Extract<ThreadItem, { kind: 'user' }> }
  /** `live`: still being written. `answer`: the whole message this text is part of, for Copy answer. */
  | { key: string; kind: 'prose'; text: string; answer: string; live: boolean; lead: boolean }
  | { key: string; kind: 'steps'; cards: readonly ToolCardData[]; label: string; /** Set where this line also carries the turn's summary and nothing below opens its changes. */ diffOf?: string; lead: boolean }
  /** The last thing the agent did failed: said in the thread. A failed step it went on from is inside its steps line. */
  | { key: string; kind: 'failed'; card: ToolCardData; lead: boolean }
  | { key: string; kind: 'note'; text: string; tone: 'muted' | 'warning' | 'error'; lead: boolean }
  | { key: string; kind: 'picture'; messageId: string; index: number; name: string; lead: boolean }
  | { key: string; kind: 'summary'; text: string; /** Seconds the turn took; absent = not reported. */ worked?: number; files: number; /** What `session.diff` opens for this turn; absent = no changes kept. */ diffOf?: string; lead: boolean };

export interface ChatRows {
  rows: ChatRow[];
  /** Of a turn that still runs: the steps since its last text and every step running now. They belong to the live line. */
  live: readonly ToolCardData[];
}

const fileOf = (card: ToolCardData): string | null => {
  const p = (card.input as { file_path?: unknown; notebook_path?: unknown } | null)?.file_path ?? (card.input as { notebook_path?: unknown } | null)?.notebook_path;
  return typeof p === 'string' ? p : null;
};

/** "Ran 5 commands, read 3 files and 4 more steps". One step alone says what it did. The same file twice is one file. */
export function stepsLabel(cards: readonly ToolCardData[]): string {
  const W = PHONE_CHAT.copy;
  const failed = cards.filter((x) => x.state === 'failed').length;
  const end = failed > 0 ? ` \u00b7 ${W.failedSteps(failed)}` : '';
  // A lone command is counted like several: the raw command is read in the opened step, never as the line.
  if (cards.length === 1 && C.foldKinds[cards[0]!.name]?.one !== 'command') return `${stepTitle(cards[0]!.name, cards[0]!.input)}${end}`;
  const groups = new Map<string, { verb: string; one: string; many: string; loose: number; files: Set<string>; steps: number }>();
  let other = 0;
  for (const card of cards) {
    const spec = C.foldKinds[card.name];
    if (!spec) { other += 1; continue; }
    const key = `${spec.verb} ${spec.one}`;
    const g = groups.get(key) ?? { ...spec, loose: 0, files: new Set<string>(), steps: 0 };
    const file = spec.one === 'file' ? fileOf(card) : null;
    if (file) g.files.add(file); else g.loose += 1;
    g.steps += 1;
    groups.set(key, g);
  }
  if (groups.size === 0) return `${W.otherSteps(cards.length)}${end}`;
  const all = [...groups.values()];
  const named = all.slice(0, PHONE_CHAT.stepKinds);
  other += all.slice(PHONE_CHAT.stepKinds).reduce((n, g) => n + g.steps, 0);
  const said = named.map((g, i) => { const n = g.files.size + g.loose; return `${i === 0 ? g.verb : g.verb.toLowerCase()} ${n} ${n === 1 ? g.one : g.many}`; }).join(', ');
  return `${said}${other > 0 ? ` ${W.andMoreSteps(other)}` : ''}${end}`;
}

const sameCards = (a: readonly ToolCardData[], b: readonly ToolCardData[]): boolean => a.length === b.length && a.every((x, i) => { const y = b[i]!; return x === y || (x.id === y.id && x.state === y.state && x.output === y.output); });
/** Two versions of a row that would be drawn the same. */
function sameChatRow(a: ChatRow, b: ChatRow): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  const keys = Object.keys(b) as (keyof ChatRow)[];
  return Object.keys(a).length === keys.length && keys.every((k) => a[k] === b[k] || ((k as string) === 'cards' && sameCards((a as Extract<ChatRow, { kind: 'steps' }>).cards, (b as Extract<ChatRow, { kind: 'steps' }>).cards)));
}

/**
 * The rows of a thread. `items` come from `threadItems` (without streams), `streams` are the texts being written (by message id), `partial`
 * the ids of messages still being written. A row that did not change is the same object as in `prev`, so the list redraws only what moved.
 */
export function chatRows(items: readonly ThreadItem[], o: { streams?: readonly { id: string; text: string }[]; partial?: ReadonlySet<string>; working: boolean; /** A request of this chat waits: the step it is about has not run, and its card says what it is. */ asks?: boolean; prev?: ReadonlyMap<string, ChatRow> }): ChatRows {
  const out: ChatRow[] = [];
  let lead = true;
  let steps: ToolCardData[] = [];
  /** Running now, while the turn runs: the live line's, never a row that reads as done. */
  let running: ToolCardData[] = [];
  const take = (card: ToolCardData) => { if ((o.working || o.asks) && card.state === 'running') running.push(card); else steps.push(card); };
  let worked: number | null = null;
  let sumKey = '';
  let files = 0;
  let diffOf: string | undefined;
  const push = (row: ChatRow) => { out.push(row); lead = false; };
  const putSteps = (cards: ToolCardData[]) => { if (cards.length > 0) push({ key: `steps:${cards[0]!.id}`, kind: 'steps', cards, label: stepsLabel(cards), lead }); };
  // A reply has at most one work line: it stands where the turn's first steps were and takes every later one (not the ones that wait).
  let work: { at: number; cards: ToolCardData[] } | null = null;
  const flushSteps = () => {
    if (steps.length === 0) return;
    if (work) work.cards.push(...steps);
    else { work = { at: out.length, cards: [...steps] }; putSteps(work.cards); }
    steps = [];
  };
  /** The turn is over: its last step, when it failed, is said in the open; then the one summary line. */
  const endTurn = () => {
    const last = steps.at(-1);
    if (last?.state === 'failed') { steps.pop(); flushSteps(); push({ key: `failed:${last.id}`, kind: 'failed', card: last, lead }); }
    else flushSteps();
    if (work) out[work.at] = { ...(out[work.at] as Extract<ChatRow, { kind: 'steps' }>), cards: [...work.cards], label: stepsLabel(work.cards) };
    work = null;
    if (worked !== null || files > 0) {
      const text = [worked !== null ? PHONE_CHAT.copy.worked(worked) : null, files > 0 ? C.copy.filesChanged(files) : null].filter(Boolean).join(' \u00b7 ');
      push({ key: `sum:${sumKey}`, kind: 'summary', text, ...(worked !== null ? { worked } : {}), files, ...(diffOf ? { diffOf } : {}), lead });
    }
    worked = null; files = 0; sumKey = ''; diffOf = undefined;
  };
  // While the turn runs its helpers are said once, by the live line, and listed in This chat.
  const turnFrom = o.working ? items.findLastIndex((x) => x.kind === 'user' && !x.queued && !x.paused) : items.length;
  for (const [at, item] of items.entries()) {
    if (item.kind === 'user') {
      if (item.queued && !item.paused) continue;
      steps.push(...running);
      running = [];
      endTurn();
      out.push({ key: item.key, kind: 'user', item });
      lead = true;
      continue;
    }
    if (item.kind !== 'agent') continue;
    const answer = item.pieces.flatMap((p) => (p.kind === 'prose' ? [p.text] : [])).join('\n\n').trim();
    const lastProse = o.partial?.has(item.key) ? item.pieces.findLast((p) => p.kind === 'prose')?.key : undefined;
    for (const p of item.pieces) {
      if (p.kind === 'card') take(p.card);
      else if (p.kind === 'fold') p.cards.forEach(take);
      else if (p.kind === 'prose') { flushSteps(); push({ key: p.key, kind: 'prose', text: p.text, answer, live: p.key === lastProse, lead }); }
      else if (p.kind === 'picture') { flushSteps(); push({ key: p.key, kind: 'picture', messageId: p.messageId, index: p.index, name: p.name, lead }); }
      else if (p.worked !== undefined) { worked = (worked ?? 0) + p.worked; sumKey ||= p.key; }
      else if (p.files !== undefined) { files = Math.max(files, p.files); sumKey ||= p.key; diffOf = p.diffOf ?? diffOf; }
      else if (p.helper && at > turnFrom) continue;
      else { flushSteps(); push({ key: p.key, kind: 'note', text: p.text, tone: p.tone, lead }); }
    }
  }
  for (const s of o.streams ?? []) {
    if (!s.text.trim()) continue;
    flushSteps();
    push({ key: `${s.id}:t:0`, kind: 'prose', text: s.text.trim(), answer: s.text.trim(), live: true, lead });
  }
  let live: readonly ToolCardData[] = [];
  if (o.working) { live = [...steps, ...running]; steps = []; }
  endTurn();
  const prev = o.prev;
  return { rows: prev ? out.map((r) => { const was = prev.get(r.key); return was && sameChatRow(was, r) ? was : r; }) : out, live };
}

/** A plain sentence for a raw RPC error. The raw text stays available as `detail`. */
export function friendlyRpc(raw: string): { text: string; detail: string } {
  const hay = raw.trim().split('\n')[0]!.toLowerCase(); // ticket 2017: the first line only, so output under a sentence never rewrites it
  const hit = C.errorRules.find((rule) => rule.includes.some((bit) => hay.includes(bit)));
  return { text: hit?.text ?? C.copy.errorGeneric, detail: raw };
}

/**
 * IDX-1113: what to tell the person. A known failure keeps its plain sentence. A refusal the Mac worded itself ("Change to Run without
 * asking on the Mac", "This account is billed per token...") is shown as the Mac wrote it, so it is never replaced by "That did not work".
 * Raw machine output (JSON, a stack, a very long line) still falls back to the generic sentence; the raw text stays behind Details.
 */
export function rpcReason(raw: string): { text: string; detail: string } {
  // ticket 2017: a model service's own error is read first: its "revoked" or "forbidden" is about the account, not this phone.
  const service = /^(?:Error: )?API Error\b/.test(raw.trim()) ? plainFailure(raw) : null;
  if (service) return { text: service, detail: raw };
  const mapped = friendlyRpc(raw);
  if (mapped.text !== C.copy.errorGeneric) return mapped;
  const known = plainFailure(raw);
  if (known) return { text: known, detail: raw };
  // ticket 2017: a sentence with a program's output under it keeps the sentence; the whole text stays behind Details.
  const first = raw.trim().split('\n')[0]!.trim();
  const said = /[.?!]$/.test(first) ? first : raw.trim();
  const plain = said.length > 0 && said.length <= 220 && !/[\n{}[\]]/.test(said) && !/\bat\s+\S+:\d+/.test(said) && /[a-z]{3}/i.test(said) && !machineWords(said);
  return { text: plain ? said : mapped.text, detail: raw };
}

/**
 * IDX-1529: a short line that is still machine output, never shown as the reason: a schema check ("Invalid input: expected string,
 * received undefined", "Required", "Unrecognized key"), an RPC method name ("session.setModel"), an error class name or code.
 */
export function machineWords(said: string): boolean {
  return /^(?:error|fatal): /i.test(said) // ticket 2017: a command's own line
    || /^(invalid|expected|required|unrecognized|unknown method|no handler|method not found)\b/i.test(said)
    || /\b(received|zod|schema|rpc|errno|undefined|null)\b/i.test(said)
    || /\b[a-z]+\.[a-z][A-Za-z]+\b/.test(said.replace(/\b[\w-]+\.(?:ts|tsx|js|jsx|mjs|json|md|css|py|sh|toml|yaml|yml|txt|env|html|swift)\b/g, '')) // a file's name is not a method's
    || /\b[A-Z][a-z]+Error\b|\bE[A-Z]{3,}\b/.test(said);
}

/** True when a failed send should wait for the Mac instead of being dropped. */
export function isReachabilityError(raw: string): boolean {
  return friendlyRpc(raw).text === C.copy.macUnreachable;
}

/** The name a person reads, and the shorter chip. Unknown id stays the id. No id uses the fallback. */
export function modelLabel(id: string | undefined, names: Readonly<Record<string, string>>, unknown: string, max: number = C.modelChipChars): { full: string; chip: string } {
  // One format: the Mac's display name; a bare alias with no name ("opus") is capitalised, and the default reads as the default.
  const alias = id && /^[a-z]+$/.test(id) && id !== 'default' ? `${id[0]!.toUpperCase()}${id.slice(1)}` : id;
  const full = !id || id === 'default' ? unknown : (names[id] || alias || id);
  const chip = full.length > max ? `${full.slice(0, max - 1)}…` : full;
  return { full, chip };
}

/** 300 messages for a render-time check: user, then an assistant turn with two finished tools. */
export function longChatFixture(count = 300): Message[] {
  const out: Message[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 2 === 0) out.push({ id: `u${i}`, sessionId: 's', role: 'user', parts: [{ type: 'text', text: `note ${i}` }], ts: i } as Message);
    else out.push({
      id: `a${i}`, sessionId: 's', role: 'assistant', ts: i,
      parts: [
        { type: 'text', text: `answer ${i}` },
        { type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command: 'pnpm test' } },
        { type: 'tool_use', id: `e${i}`, name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } },
      ],
    } as Message);
  }
  return out;
}

/**
 * After a failed run: had the agent already done something? Then the way on is Continue, and the whole message again only on a second tap.
 * The phone holds one page of the chat, so a prompt that is not in it counts as work done (a long turn is exactly that case).
 */
export const runDidWork = (messages: readonly Message[]): boolean => !turnPrompt(messages) || turnDidWork(messages);
