import { CHAT_FORK } from '#config';
import { HANDOVER } from '@idx/protocol/config-handover';
import type { PermissionMode, Profile } from '../../host/rpc';
import type { Actions } from '../../store/actions';
import type { IdxStore } from '../../store/store';

/*
 * Continue a chat on another agent, in place: same project, title and place in the list, in that agent's own mode (never the
 * old chat's), with what was typed still in the box. The carried conversation travels hidden with the next message; nothing is sent here.
 */

export async function continueInAgent(
  d: { actions: Actions; store: IdxStore; client?: unknown },
  p: { parentId: string; target: Profile; model: string | null; effort: string | null; mode: PermissionMode; typed: string; fromLabel: string | null; to: { cli: string; model: string } | null },
): Promise<boolean> {
  const s = await d.actions.continueChatIn(p.parentId, { profileId: p.target.id, model: p.model, effort: p.effort, mode: p.mode, typed: p.typed, fromLabel: p.fromLabel, to: p.to });
  return s !== null;
}

// ---------- reading a carried conversation back out of a sent message ----------

const P = CHAT_FORK.copy.pack;
const HEAD = (() => {
  // The heading's fixed words around its three slots, from the one sentence the host writes.
  const parts = P.heading('\u0000', '\u0001', '\u0002').split(/[\u0000\u0001\u0002]/);
  return { lead: parts[0]!, afterCli: parts[1]!, afterTitle: parts[2]!, afterId: parts[3]! };
})();

const THERE_LEAD = P.modelThere('\u0000').split('\u0000')[0]!;
const HERE_LEAD = P.modelHere('\u0000', '').split('\u0000')[0]!;

/**
 * The pack with the two models named by their display names (the host knows only ids): the one the conversation ran on and the one it
 * goes on with. The hand-over line reads them back, so it says "Gemini 3.8 Flash → Grok 4.7" even after a restart.
 */
export function withModels(pack: string, from: string | null, to: { cli: string; model: string } | null): string {
  const lines = pack.split('\n');
  const rest = lines.slice(1).filter((l) => !l.startsWith(THERE_LEAD) && !l.startsWith(HERE_LEAD));
  return [lines[0]!, ...(from ? [P.modelThere(from)] : []), ...(to ? [P.modelHere(to.cli, to.model)] : []), ...rest].join('\n');
}

export interface CarriedTurn { ask: string; replies: string[] }
export interface CarriedParts { pack: string; request: string; cli: string; title: string; parentId: string; exchanges: number; listed: number; model: string | null; toModel: string | null; toCli: string | null; turns: CarriedTurn[] }

/** The exchanges a pack carried word for word, in order (the "Me:" and "Reply:" blocks under its turns heading). */
export function carriedTurns(pack: string): CarriedTurn[] {
  const at = pack.indexOf(`## ${P.turns}\n`);
  if (at < 0) return [];
  const body = pack.slice(at + P.turns.length + 4).replace(new RegExp(`\\n${P.next}$`), '');
  const out: CarriedTurn[] = [];
  let cur: { kind: 'ask' | 'reply'; text: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const t = cur.text.join('\n').trim();
    if (cur.kind === 'ask') out.push({ ask: t, replies: [] });
    else if (out.length > 0) out[out.length - 1]!.replies.push(t);
    cur = null;
  };
  for (const line of body.split('\n')) {
    if (line.startsWith(`${P.me}: `)) { flush(); cur = { kind: 'ask', text: [line.slice(P.me.length + 2)] }; continue; }
    if (line.startsWith(`${P.reply}: `)) { flush(); cur = { kind: 'reply', text: [line.slice(P.reply.length + 2)] }; continue; }
    if (cur) (cur as { text: string[] }).text.push(line);
  }
  flush();
  return out;
}

/**
 * Splits a first message into the carried conversation and what the person asked. It is carried only when it starts with the hand-off
 * heading; the request is what follows the pack's closing line. Anything else is an ordinary message (null).
 */
/** The first wording of the hand-over heading (before 21 Nov 08:00); chats that already carry it still read as one line, never as text. */
const LEGACY_HEAD = /^Hand-off from an? (.+?) chat \u201C(.*)\u201D \([^)]*?chat id ([^)\s]+)\)\./;

export function splitCarried(raw: string): CarriedParts | null {
  const text = raw.replace(/\r\n/g, '\n');
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'));
  let cli: string; let title: string; let parentId: string;
  if (text.startsWith(HEAD.lead)) {
    const cliEnd = firstLine.indexOf(HEAD.afterCli, HEAD.lead.length);
    const titleEnd = firstLine.lastIndexOf(HEAD.afterTitle);
    const idEnd = firstLine.lastIndexOf(HEAD.afterId);
    if (cliEnd < 0 || titleEnd < 0 || idEnd < 0 || titleEnd < cliEnd) return null;
    cli = firstLine.slice(HEAD.lead.length, cliEnd); title = firstLine.slice(cliEnd + HEAD.afterCli.length, titleEnd); parentId = firstLine.slice(titleEnd + HEAD.afterTitle.length, idEnd);
  } else {
    const m = LEGACY_HEAD.exec(firstLine);
    if (!m) return null;
    cli = m[1]!; title = m[2]!; parentId = m[3]!;
  }
  // The person's words follow the pack's own closing line. A message that starts with the heading is carried even if that line is gone
  // (a transcript re-read can lose it): then all of it is the pack and nothing of it is ever drawn as a message.
  const close = [...text.matchAll(new RegExp(`\\n[ \\t]*${P.next}[ \\t]*(?:\\n|$)`, 'g'))].at(-1);
  const pack = close ? text.slice(0, close.index! + close[0].trimEnd().length) : text;
  const request = close ? text.slice(close.index! + close[0].length).trim() : '';
  const exchanges = (pack.match(new RegExp(`^${P.me}: `, 'gm')) ?? []).length;
  const listed = (pack.match(/^- Exchange \d+: /gm) ?? []).length;
  const head = pack.split('\n').slice(1, 4);
  const lineOf = (lead: string): string | null => { const l = head.find((x) => x.startsWith(lead)); return l ? l.slice(lead.length).replace(/\.$/, '') : null; };
  const here = lineOf(HERE_LEAD);
  return {
    model: lineOf(THERE_LEAD), toCli: here?.split(' \u00B7 ')[0] ?? null, toModel: here?.split(' \u00B7 ').slice(1).join(' \u00B7 ') || null, turns: carriedTurns(pack),
    pack, request, cli, title, parentId, exchanges, listed,
  };
}

const baseName = (path: string): string => path.split(/[/\\]/).pop() || path;

const between = (line: string, sample: (name: string) => string): string | null => {
  const [before, after] = sample('\u0000').split('\u0000');
  if (!before || after === undefined || !line.startsWith(before) || !line.endsWith(after)) return null;
  const name = line.slice(before.length, line.length - after.length);
  return name === '' ? null : name;
};

/**
 * Plain lines for the divider fold: only what the sent pack actually contains, and a picture counts as sent
 * only when this message also carries that picture.
 */
export function givenLines(pack: string, imagePaths: readonly string[]): string[] {
  const lines: string[] = [];
  if (pack.includes(HANDOVER.copy.resumed)) lines.push(HANDOVER.copy.given.resumed);
  else if (pack.includes(HANDOVER.copy.fresh)) lines.push(HANDOVER.copy.given.fresh);
  const parts = splitCarried(pack);
  if (parts && parts.exchanges > 0) lines.push(HANDOVER.copy.given.exchanges(parts.exchanges));
  for (const turn of parts?.turns ?? []) {
    if (turn.ask !== '') lines.push(HANDOVER.copy.given.asked(turn.ask));
    for (const reply of turn.replies) if (reply !== '') lines.push(HANDOVER.copy.given.replied(reply));
  }
  if (parts && parts.listed > 0) lines.push(HANDOVER.copy.given.listed(parts.listed));
  const sent = new Set(imagePaths.map(baseName));
  const mentioned = new Set<string>();
  for (const match of pack.matchAll(/@(\/[^\s]+)/g)) {
    const name = baseName(match[1]!.replace(/%40/g, '@'));
    if (name !== '') mentioned.add(name);
  }
  let named = false;
  for (const line of pack.split('\n')) {
    const picture = between(line, HANDOVER.copy.pictureSent);
    if (picture) {
      lines.push(sent.has(picture) ? HANDOVER.copy.given.pictureSent(picture) : HANDOVER.copy.given.pictureNot(picture));
      continue;
    }
    const gone = between(line, HANDOVER.copy.pictureGone);
    if (gone) { lines.push(line); continue; }
    const file = between(line, HANDOVER.copy.fileSent);
    if (file) lines.push(mentioned.has(file) ? HANDOVER.copy.given.fileSent(file) : HANDOVER.copy.given.fileNot(file));
    if (!named && (line.includes(CHAT_FORK.copy.pack.pictures(1)) || /\d+ pictures were attached; they are not copied into this text/.test(line))) {
      named = true;
      lines.push(HANDOVER.copy.given.pictureNamed);
    }
  }
  return lines;
}
