import { RECAP, REOPEN_COST, resolveRecapMinutes, UNITS } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { cleanAsk, cutLine, isAck } from '../sidebar/aboutLine';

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

const asks = (list: readonly string[]): string[] => list.map(cleanAsk).filter((t) => t !== '' && !isAck(t));

/** The first `RECAP.replyLines` lines with words of a reply, code fences dropped, cut to `RECAP.replyChars`. Verbatim otherwise. */
export function replyExcerpt(text: string): string {
  const lines = text.replace(/```[\s\S]*?(```|$)/g, '\n').split('\n').map((l) => l.trim()).filter((l) => /[\p{L}\p{N}]/u.test(l));
  return cutLine(lines.slice(0, RECAP.replyLines).join(' '), RECAP.replyChars);
}

/** One short line of the card. `markdown` is model or person text that may contain inline marks. */
export interface RecapLine { id: string; label: string; text: string; markdown?: boolean }

const baseName = (p: string): string => p.split(/[/\\]/).pop() || p;

/** Changed line: the count, then a few file names (the rest as a count). */
export function changedDetail(f: ChatRecap): string | null {
  if (f.files.count === 0) return null;
  const summary = RECAP.copy.files(f.files.count, f.files.add, f.files.del);
  const names = f.files.paths.slice(-3).map(baseName);
  const more = f.files.count - names.length;
  return names.length === 0 ? summary : `${summary}: ${names.join(', ')}${more > 0 ? ` +${more}` : ''}`;
}

/**
 * Up to `RECAP.maxLines` lines: what was done, which files changed, decisions (ticket and pull request), what is still open,
 * then whose turn or how long it has been idle when a line is free. There is no model prompt; these are the stored quotes.
 */
export function recapLines(v: RecapView, extra: { changed: string | null; state: string | null; idle: string }): RecapLine[] {
  const C = RECAP.copy;
  const out: RecapLine[] = [];
  if (v.lastReply) out.push({ id: 'done', label: C.doneLine, text: v.lastReply, markdown: true });
  else if (v.started) out.push({ id: 'started', label: C.started, text: v.started, markdown: true });
  if (extra.changed) out.push({ id: 'changed', label: C.changed, text: extra.changed });
  const decisions: string[] = [];
  if (v.ticket) decisions.push(v.ticket);
  if (v.pr) decisions.push(v.pr.merged ? `${v.pr.label} · ${C.merged}` : `${v.pr.label} · ${C.prOpen}`);
  if (decisions.length > 0) out.push({ id: 'decisions', label: C.decisions, text: decisions.join(' · ') });
  if (v.lastAsked) out.push({ id: 'open', label: C.stillOpen, text: v.lastAsked, markdown: true });
  if (out.length < RECAP.maxLines) out.push({ id: 'idle', label: C.idle, text: extra.idle });
  if (extra.state && out.length < RECAP.maxLines) out.push({ id: 'state', label: C.state, text: extra.state });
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
  if (n >= UNITS.million) return `${(n / UNITS.million).toFixed(1).replace(/\.0$/, '')}M`;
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
  const line = f.compacted ? `${base}, ${C.compacted}` : base;
  return { line, freshPrimary: cold && f.contextTokens >= REOPEN_COST.bigTokens, known: true };
}

/** The hand-off message for a fresh chat: quoted facts, the last asks and reply verbatim, and where the full transcript is. */
export function handoffMessage(f: ChatRecap, chat: { id: string; title: string }, texts: Readonly<Record<string, string>> = {}): string {
  const H = { ...RECAP.copy.handoff, heading: texts['template:handoff.heading'] ?? RECAP.copy.handoff.heading, noTranscript: texts['template:handoff.noTranscript'] ?? RECAP.copy.handoff.noTranscript, next: texts['template:handoff.next'] ?? RECAP.copy.handoff.next };
  const v = recapView(f);
  const out: string[] = [H.heading, '', H.from(chat.title, chat.id), f.transcriptPath ? H.transcript(f.transcriptPath) : H.noTranscript];
  if (f.ticket) out.push(H.ticket(f.ticket));
  if (f.pr) out.push(H.pr(f.pr.url, f.pr.merged));
  if (f.files.count > 0) {
    const shown = f.files.paths.slice(-RECAP.handoffFilesMax);
    out.push(H.files(shown, f.files.count - shown.length));
  }
  if (v.started) out.push('', `${H.started}:`, quote(v.started));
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
