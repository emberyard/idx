import { PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Message } from '@idx/protocol/schemas';
import type { ToolCardData } from './chatv2.ts';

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
  | { kind: 'note'; key: string; text: string; tone: 'muted' | 'error' };

/** "Ran 2 commands, edited 1 file · Done". Consecutive same verbs add up. */
export function foldLabel(cards: readonly { name: string }[]): string {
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
  return `${bits.join(', ')} · ${C.copy.done}`;
}

/** One assistant message as rows: a run of finished tools becomes one line; a running or failed step stays on its own. */
export function piecesOf(messageId: string, parts: Message['parts'], cards: ReadonlyMap<string, ToolCardData>): RowPiece[] {
  const out: RowPiece[] = [];
  let pending: ToolCardData[] = [];
  let n = 0;
  const flush = () => {
    if (pending.length >= C.foldMin) out.push({ kind: 'fold', key: `${messageId}:fold:${n}`, cards: pending, label: foldLabel(pending) });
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
    else if (p.type === 'notice') out.push({ kind: 'note', key: `${messageId}:n:${n++}`, text: p.title, tone: p.tone === 'error' ? 'error' : 'muted' });
    else if (p.type === 'image') out.push({ kind: 'note', key: `${messageId}:i:${n++}`, text: PHONE_NATIVE.chat.pictureOnMac(baseName(p.path)), tone: 'muted' });
  }
  flush();
  return out;
}

const baseName = (path: string): string => path.split(/[\\/]/).pop() || path;

export type ThreadItem =
  | { key: string; kind: 'user'; text: string }
  | { key: string; kind: 'agent'; pieces: RowPiece[] }
  | { key: string; kind: 'stream'; text: string }
  | { key: string; kind: 'working' };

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
  for (const m of messages) {
    if (m.role === 'tool') continue;
    if (m.role === 'user') {
      // A picture the phone cannot show yet still says it is there (it used to vanish from the thread).
      let row = userRow.get(m);
      if (!row) {
        const text = m.parts.map((p) => (p.type === 'text' ? p.text : p.type === 'image' ? PHONE_NATIVE.chat.pictureOnMac(baseName(p.path)) : '')).join('\n').trim();
        row = text ? { key: m.id, kind: 'user', text } : { key: m.id, kind: 'user', text: '' };
        userRow.set(m, row);
      }
      if (row.kind === 'user' && row.text) items.push(row);
      continue;
    }
    const sig = cardSig(m.parts, cards);
    const hit = agentRow.get(m);
    if (hit && hit.sig === sig) { items.push(hit.item); continue; }
    const pieces = piecesOf(m.id, m.parts, cards);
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
  const full = !id ? unknown : (names[id] || id);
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
