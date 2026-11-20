import { CHAT_FORK } from '#config';
import type { PermissionMode, Profile } from '../../host/rpc';
import type { Actions } from '../../store/actions';
import type { CarriedChat, IdxStore } from '../../store/store';

/*
 * ticket 1266: continue a chat on another agent. A NEW chat draft opens in the same project on the chosen account and model, in that
 * agent's own mode (never the old chat's), with the carried conversation attached to it and what the person had typed in its box. Nothing
 * is created or sent until Enter; the first send links both chats and carries the conversation before the typed words. The old chat is kept.
 */

export interface PackShape { text: string; chars: number; turns: number; omittedTurns: number; title: string; cli: string; model: string | null }

export function carriedFrom(pack: PackShape): CarriedChat {
  return { text: pack.text, chars: pack.chars, turns: pack.turns, omitted: pack.omittedTurns, title: pack.title, cli: pack.cli, model: pack.model };
}

export async function continueInAgent(
  d: { actions: Actions; store: IdxStore; client?: unknown },
  p: { parentId: string; target: Profile; model: string | null; effort: string | null; mode: PermissionMode; typed: string; pack: PackShape },
): Promise<boolean> {
  const parent = d.store.getState().sessions[p.parentId];
  if (!parent) return false;
  await d.actions.openChat(parent.projectId, p.parentId);
  await d.actions.newSession();
  if (d.store.getState().draft.profileId !== p.target.id) d.actions.setDraftProfile(p.target.id, { remember: false });
  d.store.setState((s) => ({
    draft: {
      ...s.draft, model: p.model, mode: p.mode,
      chatOptions: p.effort ? { ...(s.draft.chatOptions ?? {}), effort: p.effort as never } : s.draft.chatOptions,
    },
    forkPending: { projectId: parent.projectId, parentId: p.parentId, carry: carriedFrom(p.pack) },
    ...(p.typed.trim() ? { composerPut: { key: parent.projectId, text: p.typed, nonce: (s.composerPut?.nonce ?? 0) + 1 } } : {}),
    composerFocus: s.composerFocus + 1,
  }));
  return true;
}

// ---------- reading a carried conversation back out of a sent message ----------

const P = CHAT_FORK.copy.pack;
const HEAD = (() => {
  // The heading's fixed words around its three slots, from the one sentence the host writes.
  const parts = P.heading('\u0000', '\u0001', '\u0002').split(/[\u0000\u0001\u0002]/);
  return { lead: parts[0]!, afterCli: parts[1]!, afterTitle: parts[2]!, afterId: parts[3]! };
})();

export interface CarriedParts { pack: string; request: string; cli: string; title: string; parentId: string; exchanges: number; listed: number }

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
  return {
    pack, request, cli: firstLine.slice(HEAD.lead.length, cliEnd), title: firstLine.slice(cliEnd + HEAD.afterCli.length, titleEnd),
    parentId: firstLine.slice(titleEnd + HEAD.afterTitle.length, idEnd), exchanges, listed,
  };
}
