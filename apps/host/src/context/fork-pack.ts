import { CHAT_FORK, CHAT_MEMORY } from '@idx/protocol/config';
import type { ContextEntry, ForkPack, Message } from '@idx/protocol/schemas';
import { cut } from './context-extract.js';

/*
 * IDX-460 A3: the hand-off pack for "Fork to another CLI". Pure. Built only from the chat's memory record (each line keeps its source
 * words and time) and its newest turns, word for word; no model summary. Order: heading, transcript path, record lines, then as many of
 * the newest turns as fit in `budget` (oldest of those first). The record and the heading always fit before any turn is added.
 */

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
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

/** The newest turns: each is the person's message and the replies with text after it, main thread only. */
export function turnsOf(messages: readonly Message[]): Array<{ ask: string; replies: string[] }> {
  const out: Array<{ ask: string; replies: string[] }> = [];
  for (const m of messages) {
    if (m.parentToolUseId !== undefined) continue;
    const t = textOf(m);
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
}

export function buildForkPack(p: PackInput): ForkPack {
  const budget = p.budget ?? CHAT_FORK.budgetChars;
  const P = CHAT_FORK.copy.pack;
  const head: string[] = [P.heading(p.cli, p.title, p.chatId), p.transcriptPath ? P.transcript(p.transcriptPath) : P.noTranscript, ''];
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
  let text = [...head, ...(lines.length ? [`## ${P.recorded}`, ...lines, ''] : [])].join('\n');
  if (len(text) > budget) text = cut(text, budget);
  const all = turnsOf(p.messages);
  const picked: string[] = [];
  // Room kept for the turns heading, the "left out" line (longest form) and the closing line, so the tail always fits once turns are picked.
  let used = len(text) + len(`## ${P.turns}\n`) + len(`${P.omitted(all.length)}\n`) + len(`\n${P.next}`);
  for (let i = all.length - 1; i >= 0 && picked.length < CHAT_FORK.turns; i--) {
    const t = all[i]!;
    const one = [`${P.me}: ${cut(t.ask, CHAT_FORK.turnChars)}`, ...t.replies.map((r) => `${P.reply}: ${cut(r, CHAT_FORK.turnChars)}`)].join('\n') + '\n';
    if (used + len(one) > budget) break;
    used += len(one);
    picked.unshift(one);
  }
  const omitted = all.length - picked.length;
  const omitLine = omitted > 0 ? `${P.omitted(omitted)}\n` : '';
  if (picked.length > 0 || omitted > 0) {
    const tail = `## ${P.turns}\n${picked.join('\n')}${omitLine}\n${P.next}`;
    text = len(text) + len(tail) <= budget ? `${text}${tail}` : text;
  } else text = `${text}${P.next}`;
  return { chatId: p.chatId, text, chars: len(text), budget, entries, turns: picked.length, omittedTurns: omitted, transcriptPath: p.transcriptPath };
}
