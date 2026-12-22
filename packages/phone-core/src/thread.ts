import { ACP_TURN, INTERRUPT, PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Message } from '@idx/protocol/schemas';
import type { ToolCardData } from './chatv2.ts';
import { agentNoteOf, reviewCommentsOf, type PhoneReviewComment } from './ship.ts';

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
  | { kind: 'note'; key: string; text: string; tone: 'muted' | 'warning' | 'error'; stopped?: true }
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
    else if (p.type === 'files_changed') out.push({ kind: 'note', key: `${messageId}:f:${n++}`, text: A.changedFiles(p.files.length), tone: 'muted' });
    else if (p.type === 'worked') out.push({ kind: 'note', key: `${messageId}:w:${n++}`, text: A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount), tone: 'muted' });
    else if (p.type === 'notice') {
      const stopped = p.kind === 'stopped';
      out.push({ kind: 'note', key: `${messageId}:n:${n++}`, text: stopped ? `${p.title} · ${INTERRUPT.copy.stoppedDetail}` : p.title, tone: p.tone === 'error' ? 'error' : p.tone === 'warning' && !stopped ? 'warning' : 'muted', ...(stopped ? { stopped: true as const } : {}) });
    }
    // IDX-1529: a sub-agent or background job row (the iPhone dropped these; the desktop and the web phone show them).
    // Only when its starting call is not already a card on screen (the Agent card names it then), so nothing shows twice.
    else if (p.type === 'task' && !(p.toolUseId && cards.has(p.toolUseId))) out.push({ kind: 'note', key: `${messageId}:k:${n++}`, text: taskLabel(p), tone: 'muted' });
    else if (p.type === 'image') out.push({ kind: 'picture', key: `${messageId}:i:${n++}`, messageId, index: images++, name: baseName(p.path) });
  }
  flush();
  return out;
}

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
  | { key: string; kind: 'user'; text: string; /** IDX-1166: line comments this message carries, and the note put in front of it after a revert. */ comments?: { label: string; items: readonly PhoneReviewComment[] }; agentNote?: { label: string; note: string }; files?: readonly { name: string; mark?: string }[]; /** IDX-1113: the pictures the message carries, shown from the Mac's preview. */ pictures?: readonly { index: number; name: string }[]; note?: string; noteTone?: 'info' | 'warning' | 'error'; held?: true; /** Still waiting to send. Painted after the live step. */ queued?: true; /** ticket 1878: never read; stays in its place with its actions. */ paused?: { reason: string; resumeAt?: number | undefined } }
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
        const item: ThreadItem = { key: m.id, kind: 'user', text, ...(comments ? { comments } : {}), ...(agentNote ? { agentNote } : {}), ...(files.length > 0 ? { files } : {}), ...(pictures.length > 0 ? { pictures } : {}), ...(note?.type === 'notice' ? { note: note.title, ...(note.tone ? { noteTone: note.tone } : {}) } : {}), ...(held ? { held: true as const } : {}), ...(m.queued ? { queued: true as const } : {}), ...(m.paused ? { paused: m.paused } : {}) };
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

/** A plain sentence for a raw RPC error. The raw text stays available as `detail`. */
export function friendlyRpc(raw: string): { text: string; detail: string } {
  const hay = raw.toLowerCase();
  const hit = C.errorRules.find((rule) => rule.includes.some((bit) => hay.includes(bit)));
  return { text: hit?.text ?? C.copy.errorGeneric, detail: raw };
}

/**
 * IDX-1113: what to tell the person. A known failure keeps its plain sentence. A refusal the Mac worded itself ("Change to Run without
 * asking on the Mac", "This account is billed per token...") is shown as the Mac wrote it, so it is never replaced by "That did not work".
 * Raw machine output (JSON, a stack, a very long line) still falls back to the generic sentence; the raw text stays behind Details.
 */
export function rpcReason(raw: string): { text: string; detail: string } {
  const mapped = friendlyRpc(raw);
  if (mapped.text !== C.copy.errorGeneric) return mapped;
  const said = raw.trim();
  const plain = said.length > 0 && said.length <= 220 && !/[\n{}[\]]/.test(said) && !/\bat\s+\S+:\d+/.test(said) && /[a-z]{3}/i.test(said) && !machineWords(said);
  return { text: plain ? said : mapped.text, detail: raw };
}

/**
 * IDX-1529: a short line that is still machine output, never shown as the reason: a schema check ("Invalid input: expected string,
 * received undefined", "Required", "Unrecognized key"), an RPC method name ("session.setModel"), an error class name or code.
 */
export function machineWords(said: string): boolean {
  return /^(invalid|expected|required|unrecognized|unknown method|no handler|method not found)\b/i.test(said)
    || /\b(received|zod|schema|rpc|errno|undefined|null)\b/i.test(said)
    || /\b[a-z]+\.[a-z][A-Za-z]+\b/.test(said)
    || /\b[A-Z][a-z]+Error\b|\bE[A-Z]{3,}\b/.test(said);
}

/** True when a failed send should wait for the Mac instead of being dropped. */
export function isReachabilityError(raw: string): boolean {
  return friendlyRpc(raw).text === C.copy.macUnreachable;
}

/** Append a message to send later. A blank or a full queue is left as it is. */
export function queueSend(queue: readonly string[], text: string): readonly string[] {
  const t = text.trim();
  if (!t || queue.length >= C.queueMax) return queue;
  return [...queue, t];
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
