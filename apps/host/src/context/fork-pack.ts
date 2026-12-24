import { CHAT_FORK, CHAT_MEMORY, RECAP } from '@idx/protocol/config';
import { CHAT_LINK, chatLinkMarkdown } from '@idx/protocol/config-chat-links';
import type { ContextEntry, ForkPack, Message } from '@idx/protocol/schemas';
import { cut } from './context-extract.js';
import { hideSecrets } from '@idx/protocol/secret-mask';

/*
 * IDX-460 A3: the hand-off pack for "Fork to another CLI". Pure. Built only from the chat's memory record (each line keeps its source
 * words and time) and its newest turns, word for word; no model summary. Order: heading, transcript path, record lines, then as many of
 * the newest turns as fit in `budget` (oldest of those first). The record and the heading always fit before any turn is added.
 */

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [hideSecrets(p.text)] : [])).join('\n').trim();
const PICS = CHAT_FORK.copy.pack.pictures;
const len = (s: string): number => Array.from(s).length;

const SOURCE: Record<string, string> = { user: 'your message', assistant: 'a reply', tool: 'a tool result', system: 'a system row' };
function sourceWords(e: ContextEntry): string {
  const s = e.source;
  const what = e.origin === 'user' && s.kind === 'user' ? 'added by you'
    : s.kind === 'message' ? SOURCE[s.role ?? ''] ?? 'a message'
    : s.kind === 'tool' ? 'a tool call' : s.kind === 'permission' ? 'an approval' : s.kind === 'label' ? 'git' : 'you';
  const edited = e.origin === 'edited' ? ', edited by you' : '';
  return `${what}${edited}, ${new Date(s.ts).toISOString().slice(0, CHAT_FORK.stampChars).replace('T', ' ')} UTC`;
}

function detailWords(e: ContextEntry): string {
  const d = e.detail;
  if (!d) return '';
  if (e.kind === 'command' && d.outcome) return ` (${d.outcome === 'ok' ? CHAT_MEMORY.copy.commandOk : d.outcome === 'failed' ? CHAT_MEMORY.copy.commandFailed : CHAT_MEMORY.copy.commandNoResult})`;
  if (e.kind === 'file' && d.add !== undefined) return ` (+${d.add} −${d.del ?? 0})`;
  if (e.kind === 'open' && d.status) return ` (${d.status})`;
  return '';
}

const HEAD_LEAD = CHAT_FORK.copy.pack.heading('\u0000', '', '').split('\u0000')[0]!;
const NEXT_LINE = `\n${CHAT_FORK.copy.pack.next}\n`;
/**
 * IDX-1266: a message that carried an earlier conversation counts only for what the person asked after it. A pack never carries a pack:
 * repeated hand-offs (A → B → C) quote each chat's own words, not the conversation it was handed.
 */
export function askOf(text: string): string {
  return carriedFirst(text)?.ask ?? text;
}
const HANDOFF = RECAP.copy.handoff;
const HANDOFF_NEXT = `\n${HANDOFF.next}\n`;
/** The fixed words around the title in the pack heading and in the hand-off's "Earlier chat" line, from the one sentence each is written from. */
const packTitle = (() => { const [a, b] = CHAT_FORK.copy.pack.heading('\u0000', '\u0001', '').split(/\u0001/); return { lead: a!.slice(a!.lastIndexOf('\u0000') + 1), tail: b!.slice(0, b!.indexOf(' ')) }; })();
const handoffTitle = (() => { const [a, b] = HANDOFF.from('\u0000', '').split('\u0000'); return { lead: a!, tail: b!.slice(0, b!.indexOf(' ')) }; })();
const between = (text: string, lead: string, tail: string): string | null => {
  const at = text.indexOf(lead);
  if (at < 0) return null;
  const from = at + lead.length;
  const end = text.indexOf(tail, from);
  return end < 0 ? null : text.slice(from, end);
};
/**
 * ticket 1816: a first message that starts with a carried conversation (a fork pack or a hand-off): the chat it came from (its title, when the
 * heading names one) and what the person typed after it ('' when nothing). Null for any other message. The chat's title is made from `ask`,
 * never from the carried words.
 */
export function carriedFirst(text: string): { parentTitle: string | null; ask: string } | null {
  // ticket 1857: the hand-off pack travels as the composer's "Pasted text" chip, so the message is `<typed words>\n\nPasted text:\n```\n<pack>\n```.
  const wrapped = /^([\s\S]*?)\n*Pasted text:\n(`{3,})\n([\s\S]*?)\n\2\s*$/.exec(text);
  if (wrapped && !text.startsWith(HEAD_LEAD) && !text.startsWith(HANDOFF.heading)) {
    const inner = carriedFirst(wrapped[3]!);
    if (inner) return { parentTitle: inner.parentTitle, ask: [wrapped[1]!.trim(), inner.ask].filter(Boolean).join('\n') };
  }
  if (text.startsWith(HEAD_LEAD) || LEGACY_LEAD.test(text)) {
    const title = between(text, packTitle.lead, packTitle.tail);
    const at = text.lastIndexOf(NEXT_LINE);
    return { parentTitle: title !== null && title.trim() !== '' ? title : null, ask: at < 0 ? '' : text.slice(at + NEXT_LINE.length).trim() };
  }
  if (text.startsWith(HANDOFF.heading)) {
    const title = between(text, handoffTitle.lead, handoffTitle.tail);
    const at = text.lastIndexOf(HANDOFF_NEXT);
    return { parentTitle: title !== null && title.trim() !== '' ? title : null, ask: at < 0 ? '' : text.slice(at + HANDOFF_NEXT.length).trim() };
  }
  return null;
}
/** The first wording of the heading (before 21 Nov 08:00): chats that already carry one are read the same way. */
const LEGACY_LEAD = /^Hand-off from an? .+? chat \u201C/;

/** The newest turns: each is the person's message and the replies with text after it, main thread only. */
export function turnsOf(messages: readonly Message[], handledPictures?: ReadonlySet<string>): Array<{ ask: string; replies: string[] }> {
  const out: Array<{ ask: string; replies: string[] }> = [];
  for (const m of messages) {
    if (m.parentToolUseId !== undefined) continue;
    const images = m.parts.filter((p) => p.type === 'image' && !handledPictures?.has(p.path)).length;
    const pictured = images > 0 ? `${PICS(images)}` : '';
    const t = m.role === 'user' ? [askOf(textOf(m)), pictured].filter(Boolean).join(' ') : textOf(m);
    if (m.role === 'user' && t !== '') out.push({ ask: t, replies: [] });
    else if (m.role === 'assistant' && t !== '' && out.length > 0) out[out.length - 1]!.replies.push(t);
  }
  return out;
}

export interface PackInput {
  chatId: string; title: string; cli: string;
  entries: readonly ContextEntry[];
  messages: readonly Message[];
  transcriptPath: string | null;
  budget?: number;
  /** IDX-1266: files the chat changed (its recap), listed when the record has no file lines of its own. */
  files?: readonly string[];
  /** IDX-1266: the model the chat ran on, named in the pack so the new chat's marker can say from what to what. */
  model?: string | null;
  /** A sentence above the quotes: the earlier session was resumed, or a fresh one was started instead. */
  preface?: string;
  /** Picture and file lines, placed before the quoted turns. Paths of pictures that travel are not also called "not copied". */
  beforeNext?: readonly string[];
  handledPictures?: ReadonlySet<string>;
  /** ticket 1918: how the chat's files stand now (`SessionService.fileState`). */
  state?: readonly string[];
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * IDX-1266: as many of the newest turns as fit, newest first (shown oldest first). The newest ask is never cut; older asks and every
 * reply are cut at `turnChars`. The turns left out are listed by number and first words (up to `omittedListMax`) so the new agent
 * knows what exists and can read it in the transcript or ask. The heading, the record and the closing line always fit.
 */
export function buildForkPack(p: PackInput): ForkPack {
  const budget = p.budget ?? CHAT_FORK.budgetChars;
  const P = CHAT_FORK.copy.pack;
  const notes = p.beforeNext ?? [];
  const link = chatLinkMarkdown(p.title, p.chatId);
  const head: string[] = [P.heading(p.cli, p.title, p.chatId), ...(link ? [CHAT_LINK.copy.sourceLine(link), CHAT_LINK.copy.readIt] : []), ...(p.preface ? [p.preface] : []), ...(p.model ? [P.modelThere(p.model)] : []), p.transcriptPath ? P.transcript(p.transcriptPath) : P.noTranscript, '', ...notes, ...(notes.length > 0 ? [''] : [])];
  const lines: string[] = [];
  let entries = 0;
  for (const kind of CHAT_MEMORY.kinds) {
    const list = p.entries.filter((e) => e.kind === kind).slice(0, CHAT_FORK.perKind);
    if (list.length === 0) continue;
    lines.push(`${CHAT_MEMORY.copy.kinds[kind]}:`);
    for (const e of list) {
      lines.push(`- ${e.text.replace(/\n+/g, ' ')}${detailWords(e)} [from ${sourceWords(e)}]`);
      entries += 1;
    }
  }
  const files = p.entries.some((e) => e.kind === 'file') ? [] : (p.files ?? []);
  const fileLine = files.length > 0 ? [P.files(files.slice(0, CHAT_FORK.filesMax), Math.max(0, files.length - CHAT_FORK.filesMax)), ''] : [];
  const state = p.state && p.state.length > 0 ? [...p.state, ''] : [];
  let text = [...head, ...state, ...(lines.length ? [`## ${P.recorded}`, ...lines, ''] : []), ...fileLine].join('\n');
  if (len(text) > budget) text = cut(text, budget);
  const all = turnsOf(p.messages, p.handledPictures);
  // Room kept for the turns heading, the left-out count and "and N more" lines and the closing line, so the tail always fits once turns
  // are picked. The listed left-out exchanges then take whatever room is left (newest first).
  // A tenth of the budget at most is kept for that list, so a small budget still carries turns word for word.
  const listRoom = Math.min(Math.min(all.length, CHAT_FORK.omittedListMax) * (len(P.omittedItem(all.length, '')) + CHAT_FORK.omittedAskChars + 1), Math.floor(budget * CHAT_FORK.omittedListShare));
  let used = len(text) + len(`## ${P.turns}\n`) + len(`${P.omitted(all.length)}\n`) + len(`${P.omittedMore(all.length)}\n`) + 2 + len(`\n${P.next}`) + listRoom;
  const picked: string[] = [];
  for (let i = all.length - 1; i >= 0 && picked.length < CHAT_FORK.turns; i--) {
    const t = all[i]!;
    const newest = i === all.length - 1;
    const one = [`${P.me}: ${newest ? t.ask : cut(t.ask, CHAT_FORK.turnChars)}`, ...t.replies.map((r) => `${P.reply}: ${cut(r, CHAT_FORK.turnChars)}`)].join('\n') + '\n';
    if (used + len(one) > budget) {
      // The newest exchange is the one the new agent needs most: when it does not fit whole, its replies are cut, never the ask.
      if (!newest) break;
      const askOnly = `${P.me}: ${t.ask}\n`;
      const room = budget - used - len(askOnly);
      if (room <= 0) break;
      const replies = t.replies.length > 0 ? `${P.reply}: ${cut(t.replies.join('\n'), Math.max(1, room - len(`${P.reply}: \n`)))}\n` : '';
      const fitted = `${askOnly}${replies}`;
      if (used + len(fitted) > budget) break;
      used += len(fitted);
      picked.unshift(fitted);
      continue;
    }
    used += len(one);
    picked.unshift(one);
  }
  const omitted = all.length - picked.length;
  const omitLines: string[] = [];
  if (omitted > 0) {
    omitLines.push(P.omitted(omitted));
    // The newest left-out exchanges are listed (they are closest to what was carried), as many as fit; numbers count from the chat's start.
    const items: string[] = [];
    let room = budget - used + listRoom;
    for (let i = omitted - 1; i >= 0 && items.length < CHAT_FORK.omittedListMax; i--) {
      const line = P.omittedItem(i + 1, cut(oneLine(all[i]!.ask), CHAT_FORK.omittedAskChars));
      if (len(line) + 1 > room) break;
      room -= len(line) + 1;
      items.unshift(line);
    }
    omitLines.push(...items);
    if (omitted - items.length > 0 && items.length > 0) omitLines.push(P.omittedMore(omitted - items.length));
  }
  const omitBlock = omitLines.length > 0 ? `${omitLines.join('\n')}\n` : '';
  if (picked.length > 0 || omitted > 0) {
    const tail = `## ${P.turns}\n${omitBlock}${omitBlock && picked.length > 0 ? '\n' : ''}${picked.join('\n')}\n${P.next}`;
    text = len(text) + len(tail) <= budget ? `${text}${tail}` : text;
  } else text = `${text}${P.next}`;
  text = hideSecrets(text); // ticket 1909: a hand-off goes to another agent
  return { chatId: p.chatId, text, chars: len(text), budget, entries, turns: picked.length, omittedTurns: omitted, transcriptPath: p.transcriptPath };
}
