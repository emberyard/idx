import { CHAT_FORK } from '#config';
import type { PermissionMode, Profile } from '../../host/rpc';
import type { Actions } from '../../store/actions';
import type { CarriedChat, IdxStore } from '../../store/store';

/*
 * ticket 1266: continue a chat on another agent, in place: same project, title and place in the list, in that agent's own mode (never the
 * old chat's), with what was typed still in the box. The carried conversation travels hidden with the next message; nothing is sent here.
 */

export interface PackShape { text: string; chars: number; turns: number; omittedTurns: number; title: string; cli: string; model: string | null }

export function carriedFrom(pack: PackShape): CarriedChat {
  return { text: pack.text, chars: pack.chars, turns: pack.turns, omitted: pack.omittedTurns, title: pack.title, cli: pack.cli, model: pack.model };
}

export async function continueInAgent(
  d: { actions: Actions; store: IdxStore; client?: unknown },
  p: { parentId: string; target: Profile; model: string | null; effort: string | null; mode: PermissionMode; typed: string; pack: PackShape },
): Promise<boolean> {
  const s = await d.actions.continueChatIn(p.parentId, { profileId: p.target.id, model: p.model, effort: p.effort, mode: p.mode, carry: carriedFrom(p.pack), typed: p.typed });
  return s !== null;
}

// ---------- reading a carried conversation back out of a sent message ----------

const P = CHAT_FORK.copy.pack;
const HEAD = (() => {
  // The heading's fixed words around its three slots, from the one sentence the host writes.
  const parts = P.heading('\u0000', '\u0001', '\u0002').split(/[\u0000\u0001\u0002]/);
  return { lead: parts[0]!, afterCli: parts[1]!, afterTitle: parts[2]!, afterId: parts[3]! };
})();

export interface CarriedTurn { ask: string; replies: string[] }
export interface CarriedParts { pack: string; request: string; cli: string; title: string; parentId: string; exchanges: number; listed: number; model: string | null; turns: CarriedTurn[] }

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
export function splitCarried(text: string): CarriedParts | null {
  if (!text.startsWith(HEAD.lead)) return null;
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'));
  const cliEnd = firstLine.indexOf(HEAD.afterCli, HEAD.lead.length);
  const titleEnd = firstLine.lastIndexOf(HEAD.afterTitle);
  const idEnd = firstLine.lastIndexOf(HEAD.afterId);
  if (cliEnd < 0 || titleEnd < 0 || idEnd < 0 || titleEnd < cliEnd) return null;
  const marker = `\n${P.next}\n`;
  const at = text.lastIndexOf(marker);
  const pack = at < 0 ? (text.endsWith(`\n${P.next}`) ? text : null) : text.slice(0, at + marker.length - 1);
  if (pack === null) return null;
  const request = at < 0 ? '' : text.slice(at + marker.length);
  const exchanges = (pack.match(new RegExp(`^${P.me}: `, 'gm')) ?? []).length;
  const listed = (pack.match(/^- Exchange \d+: /gm) ?? []).length;
  const modelLead = P.modelThere('\u0000').split('\u0000')[0]!;
  const modelLine = pack.split('\n').slice(1, 3).find((l) => l.startsWith(modelLead));
  const model = modelLine ? modelLine.slice(modelLead.length).replace(/\.$/, '') : null;
  return {
    model, turns: carriedTurns(pack),
    pack, request, cli: firstLine.slice(HEAD.lead.length, cliEnd), title: firstLine.slice(cliEnd + HEAD.afterCli.length, titleEnd),
    parentId: firstLine.slice(titleEnd + HEAD.afterTitle.length, idEnd), exchanges, listed,
  };
}
