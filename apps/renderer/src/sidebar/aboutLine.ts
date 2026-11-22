import { CHAT_IDENTITY, CHAT_LABELS, chatDidLine } from '#config';
import { skipLead } from '@idx/protocol/config-chatstd';
import type { Message, Session } from '../host/rpc';

/*
 * ticket 599: the "about line" of a chat row: what the chat is about, cut from the first and the latest message the person wrote. Rules only:
 * no model, no network, no cost. Wording and numbers are in `CHAT_IDENTITY` (config.ts).
 */

const SLASH = /^\s*\/[A-Za-z][\w:-]*(?=\s|$)/;
const wordsOf = (t: string): string[] => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A message cut down to one plain line: code blocks gone, a leading slash command gone (its arguments stay), markdown and links plain. */
export function cleanAsk(raw: string): string {
  return raw
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(SLASH, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*+\d.\s|]+/gm, ' ')
    // ticket 1183 (R2-44): emphasis marks go in pairs only; a lone or intra-word underscore (is_sorted) is part of the name.
    .replace(/(\*\*|~~|\*)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<!\w)(__|_)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A reply ("ok", "yes thanks", "go ahead") is not a topic. */
export function isAck(text: string): boolean {
  const w = wordsOf(text);
  return w.length > 0 && w.length <= CHAT_IDENTITY.ackMaxWords && w.every((x) => CHAT_IDENTITY.ack.includes(x));
}

/** Cut `text` to `max` characters (code points, so any script): at the end of the first sentence when it fits, else at a word, with an ellipsis. */
export function cutLine(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  for (let i = 0; i < max && i < chars.length; i++) {
    const c = chars[i]!;
    if (!CHAT_IDENTITY.sentenceEnds.includes(c)) continue;
    const next = chars[i + 1];
    if (c === '.' && next !== undefined && next !== ' ') continue;
    if (i >= 8) return chars.slice(0, i).join('').trimEnd();
    break;
  }
  const head = chars.slice(0, max - 1).join('');
  const sp = head.lastIndexOf(' ');
  const cutAt = sp > head.length * 0.6 ? head.slice(0, sp) : head;
  return `${cutAt.trimEnd()}${CHAT_IDENTITY.ellipsis}`;
}

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ');

/**
 * ticket 1349: the asks of one message list, kept per list. A chat row's about line reads them in a store selector, which runs on every store
 * update (about 60 a second for each chat streaming): a loaded 400-turn chat re-cleaned 3 000 messages each time. A chat's list is replaced,
 * never changed in place, so a list seen before has the same asks.
 */
const asksByList = new WeakMap<readonly Message[], readonly string[]>();
function asksIn(messages: readonly Message[]): readonly string[] {
  const hit = asksByList.get(messages);
  if (hit) return hit;
  const out: string[] = [];
  for (const m of messages) {
    if (m.role !== 'user' || m.queued) continue;
    const t = cleanAsk(skipLead(textOf(m)));
    if (t && !isAck(t)) out.push(t);
  }
  asksByList.set(messages, out);
  return out;
}

/** What the person asked, oldest first: replies, empty messages and code-only messages left out. Unloaded chats fall back to the first prompt the host keeps. */
export function asksOf(session: Pick<Session, 'preview' | 'titleFull'>, messages: readonly Message[] | undefined): string[] {
  const out = messages ? [...asksIn(messages)] : [];
  if (out.length === 0) {
    const t = cleanAsk(skipLead(session.preview ?? session.titleFull ?? ''));
    if (t && !isAck(t)) out.push(t);
  }
  return out;
}

/** A row's title when it is "first → latest": the joiner already says the first ask goes on, so the first part's own cut mark is dropped (the box adds the one "…" when it clips). */
export function withoutInnerCutMark(title: string): string {
  const j = CHAT_IDENTITY.joiner;
  const at = title.indexOf(j);
  if (at <= 0) return title;
  return `${title.slice(0, at).replace(/\s*(?:\u2026|\.{3})$/u, '')}${title.slice(at)}`;
}

/** The about line: the first ask alone, or "first → latest" when the chat moved on; '' when there is nothing to say. */
export function aboutLine(session: Pick<Session, 'preview' | 'titleFull'>, messages: readonly Message[] | undefined, max: number): string {
  const asks = asksOf(session, messages);
  const first = asks[0];
  if (first === undefined) return '';
  const last = asks[asks.length - 1]!;
  if (asks.length < 2 || last.toLowerCase() === first.toLowerCase()) return cutLine(first, max);
  const j = CHAT_IDENTITY.joiner;
  const head = Math.max(6, Math.floor(max * CHAT_IDENTITY.firstShare));
  const a = cutLine(first, head);
  return `${a}${j}${cutLine(last, Math.max(6, max - Array.from(a).length - j.length))}`;
}

/**
 * ticket 702: the labels part of the row's second line: the "did" line ("7 files · +210 −40 · PR number") and the ticket when line 1 does not already name it.
 * '' when the host has read nothing for this chat. `shownTitle` is the text on line 1.
 */
export function labelsMeta(session: Pick<Session, 'labels'>, shownTitle: string): string {
  const l = session.labels;
  if (!l) return '';
  const ticket = l.ticket && !shownTitle.toUpperCase().includes(l.ticket) ? l.ticket : '';
  return [ticket, chatDidLine(l)].filter(Boolean).join(CHAT_LABELS.copy.sep);
}

/** ticket 702: an automatic title's line 1 (the about line) carries the ticket too, like the title the host prefixed. */
export function withLabelTicket(session: Pick<Session, 'labels' | 'titleSource'>, line: string): string {
  const t = session.labels?.ticket;
  return t && session.titleSource === 'auto-local' && line && !line.toUpperCase().includes(t) ? `${t}${CHAT_LABELS.titleJoiner}${line}` : line;
}

/**
 * ticket 885: the one line under a chat title in the Simpler layout, in two parts. `purpose` is what the chat is FOR (the about line, cut from what
 * the person asked); `facts` is what it did ("1 file · +290 −0", the ticket), shown after it, smaller. The facts never replace the purpose.
 */
export function rowLineParts(purpose: string, facts: string): { purpose: string; facts: string } {
  return { purpose: purpose.trim(), facts: facts.trim() };
}
