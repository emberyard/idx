import { CHAT_LINK, chatLinkMarkdown, RECAP, REOPEN_COST, resolveRecapMinutes, UNITS } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { cleanAsk, cutLine, isAck } from '../sidebar/aboutLine';
import { hideSecretsIn } from '@idx/protocol/secret-mask';

/*
 * ticket 705 O1: the recap card's words, from the host's facts (quotes, counts, patterns). Pure: the clock and the switches are passed in.
 * Nothing is paraphrased: an ask is the person's own message cut to a line; the reply is its own first lines.
 */

export interface RecapView {
  started: string | null;
  lastAsked: string | null;
  lastReply: string | null;
  files: string | null;
  ticket: string | null;
  pr: { url: string; label: string; merged: boolean } | null;
}

/** A line has something to say: at least one letter or digit ("??" or "..." is not an ask). */
const hasWords = (t: string): boolean => /[\p{L}\p{N}]/u.test(t);

/**
 * ticket 925: one quoted line as plain words. The card quotes; it never shows markdown syntax: table rows and their rules are dropped
 * (a pipe never shows), and heading, list and quote markers, bold, italics, backticks, links and inline HTML give way to their text.
 */
export function plainLine(line: string): string {
  const l = line.trim();
  if (/^\|.*\|$/.test(l) || /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l)) return '';
  return l
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+|\[[ xX]\]\s+)+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s*\|\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const asks = (list: readonly string[]): string[] => list.map((t) => plainLine(cleanAsk(t))).filter((t) => t !== '' && hasWords(t) && !isAck(t));

/** The first `RECAP.replyLines` lines with words of a reply, code fences and tables dropped, markdown made plain, cut to `RECAP.replyChars`. */
export function replyExcerpt(text: string): string {
  const lines = text.replace(/```[\s\S]*?(```|$)/g, '\n').split('\n').map(plainLine).filter(hasWords);
  return cutLine(lines.slice(0, RECAP.replyLines).join(' '), RECAP.replyChars);
}

/** One short fact of the card: a label, plain words, and (optional) hover text with the detail. */
export interface RecapLine { id: string; label: string; text: string; hover?: string }

const baseName = (p: string): string => p.split(/[/\\]/).pop() || p;

/** Changed line: the count and the lines added and removed over the whole chat; the newest file names go in the hover text. */
export function changedDetail(f: ChatRecap): { text: string; hover: string } | null {
  if (f.files.count === 0) return null;
  const names = f.files.paths.slice(-RECAP.hoverNames).reverse().map(baseName);
  return { text: RECAP.copy.files(f.files.count, f.files.add, f.files.del), hover: RECAP.copy.changedNames(names, f.files.count - names.length) };
}

/**
 * ticket 1409: the card's lead line: whose turn it is in the one status vocabulary (Finished, Needs you, Error). No known state = no lead
 * line (missing data never reads as "nothing waits on you"). Never a quote: the owner read "Done: Yes, people have tried" (a fragment
 * of a reply) and his own typed message as "Still open".
 */
export function recapLead(state: string | null): string | null {
  return state;
}

/**
 * ticket 1409: the facts under the lead line, only counts and names the chat itself produced: files changed in this chat, then the
 * ticket and pull request it names. No quotes of the person or the reply (the latest turn summary and the transcript sit right above).
 */
export function recapLines(v: RecapView, extra: { changed: { text: string; hover: string } | null }): RecapLine[] {
  const C = RECAP.copy;
  const out: RecapLine[] = [];
  if (extra.changed) out.push({ id: 'changed', label: C.changedInChat, text: extra.changed.text, hover: extra.changed.hover });
  if (v.ticket && v.pr) out.push({ id: 'decisions', label: `${C.ticket} · ${C.pr}`, text: `${v.ticket} · ${v.pr.label} ${v.pr.merged ? C.merged : C.prOpen}` });
  else if (v.ticket) out.push({ id: 'decisions', label: C.ticket, text: v.ticket });
  else if (v.pr) out.push({ id: 'decisions', label: C.pr, text: `${v.pr.label} ${v.pr.merged ? C.merged : C.prOpen}` });
  return out.slice(0, RECAP.maxLines);
}

export function recapView(f: ChatRecap): RecapView {
  const first = asks(f.firstAsks)[0] ?? null;
  const last = asks(f.lastAsks).at(-1) ?? null;
  return {
    started: first ? cutLine(first, RECAP.askChars) : null,
    lastAsked: last && last.toLowerCase() !== first?.toLowerCase() ? cutLine(last, RECAP.askChars) : null,
    lastReply: f.lastReply ? replyExcerpt(f.lastReply) || null : null,
    files: f.files.count > 0 ? RECAP.copy.files(f.files.count, f.files.add, f.files.del) : null,
    ticket: f.ticket,
    pr: f.pr ? { url: f.pr.url, label: f.pr.number !== undefined ? `#${f.pr.number}` : f.pr.url, merged: f.pr.merged } : null,
  };
}

/** Show the card: switch on, the chat was idle at least the threshold when it was opened, it is not working, and it has something said. */
export function shouldShowRecap(o: { on: boolean; minutes: number | null; idleAtOpenMs: number; working: boolean; hasMessages: boolean }): boolean {
  return o.on && !o.working && o.hasMessages && o.idleAtOpenMs >= resolveRecapMinutes(o.minutes) * UNITS.minuteMs;
}

/** 182k / 1.2M, rounded, for the cost line. */
export function tokenWords(n: number): string {
  // 999_500 rounds to 1000k. That is a million, so it uses the million form.
  if (n >= UNITS.million || (n >= UNITS.thousand && Math.round(n / UNITS.thousand) >= UNITS.thousand)) return `${(n / UNITS.million).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= UNITS.thousand) return `${Math.round(n / UNITS.thousand)}k`;
  return String(n);
}

export interface CostHint { line: string; freshPrimary: boolean; known: boolean }

/** The Labs cost hint. Only a size the CLI reported is used; none = "not reported", never a guess. */
export function costHint(f: Pick<ChatRecap, 'contextTokens' | 'compacted'>, idleMs: number, cliName: string): CostHint {
  const C = REOPEN_COST.copy;
  if (f.contextTokens === null) return { line: C.unknown(cliName), freshPrimary: false, known: false };
  const cold = idleMs > REOPEN_COST.coldAfterMs;
  const base = cold ? C.cold(tokenWords(f.contextTokens)) : C.warm(tokenWords(f.contextTokens));
  const line = f.compacted ? `${base} ${C.compacted}` : base;
  return { line, freshPrimary: cold && f.contextTokens >= REOPEN_COST.bigTokens, known: true };
}

/** The hand-off message for a fresh chat: quoted facts, the last asks and reply verbatim, and where the full transcript is. */
export function handoffMessage(facts: ChatRecap, chat: { id: string; title: string }, texts: Readonly<Record<string, string>> = {}): string {
  const H = { ...RECAP.copy.handoff, heading: texts['template:handoff.heading'] ?? RECAP.copy.handoff.heading, noTranscript: texts['template:handoff.noTranscript'] ?? RECAP.copy.handoff.noTranscript, next: texts['template:handoff.next'] ?? RECAP.copy.handoff.next };
  const f = hideSecretsIn(facts); // ticket 1909: a hand-off goes to another agent
  const v = recapView(f);
  const link = chatLinkMarkdown(chat.title, chat.id);
  const out: string[] = [H.heading, '', H.from(chat.title, chat.id), ...(link ? [CHAT_LINK.copy.sourceLine(link), CHAT_LINK.copy.readIt] : []), f.transcriptPath ? H.transcript(f.transcriptPath) : H.noTranscript];
  if (f.ticket) out.push(H.ticket(f.ticket));
  if (f.pr) out.push(H.pr(f.pr.url, f.pr.merged));
  if (f.files.count > 0) {
    const shown = f.files.paths.slice(-RECAP.handoffFilesMax);
    out.push(H.files(shown, f.files.count - shown.length));
  }
  if (v.started) out.push('', `${H.started}:`, quote(v.started));
  if (f.compactSummary) out.push('', `${H.summary}:`, quote(f.compactSummary));
  if (f.notes?.length) out.push('', `${H.notes}:`, ...f.notes.map((n) => `- ${n}`));
  const lastAsks = asks(f.lastAsks).slice(-RECAP.handoffTurns);
  if (lastAsks.length > 0 || f.lastReply) {
    out.push('', `${H.turnsHeading}:`);
    for (const a of lastAsks) out.push(`${H.you}:`, quote(cutLine(a, RECAP.handoffTurnChars)));
    if (f.lastReply) out.push(`${H.reply}:`, quote(cutLine(f.lastReply.replace(/\s+/g, ' ').trim(), RECAP.handoffTurnChars)));
  }
  out.push('', H.next, '');
  return out.join('\n');
}

const quote = (s: string): string => s.split('\n').map((l) => `> ${l}`).join('\n');
