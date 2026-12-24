import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { CLI_MARK } from '@idx/protocol/config';
import { HANDOVER } from '@idx/protocol/config-handover';
import { detectLimitMessage } from '@idx/protocol/config-limit-continue';
import type { ChatOptions, ForkPack, Message, PermissionMode, Session, SessionKind } from '@idx/protocol/schemas';
import type { LimitResumeService } from '../sessions/resume-at-reset.js';
import type { SessionService } from '../sessions/session-service.js';
import { askOf, buildForkPack } from './fork-pack.js';

/**
 * Continuing a chat in an agent that already took part: resume that agent's own provider session and
 * quote only the turns it missed. Pictures travel as pictures when this agent accepts them.
 */

export interface ChainLeg {
  id: string;
  profileId: string;
  kind: string;
  providerSessionId?: string | undefined;
  messages: Message[];
}

export interface HandoverRequest {
  fromChatId: string;
  profileId: string;
  kind: SessionKind;
  model?: string | undefined;
  permissionMode?: PermissionMode | undefined;
  chatOptions?: ChatOptions | undefined;
  asPicked?: boolean | undefined;
  title?: string | undefined;
  /** The new chat takes the old one's place: the old one is archived after the first message is taken. */
  replaces?: boolean | undefined;
}

export interface HandoverResult {
  session: Session;
  pack: ForkPack;
  images: string[];
  resumed: boolean;
  fallback: string | null;
}

const NO_PICTURES = new Set<string>(HANDOVER.noPictures);
const NO_RESUME = new Set<string>(HANDOVER.noResume);

export const acceptsPictures = (kind: string): boolean => !NO_PICTURES.has(kind);
export const canResumeKind = (kind: string): boolean => !NO_RESUME.has(kind);

/** The chat being left, then each parent, oldest first. At most `hops` parents. */
export function loadChain(fromChatId: string, parentOf: (id: string) => string | null, load: (id: string) => ChainLeg | null, hops = HANDOVER.hops): ChainLeg[] {
  const ids = [fromChatId];
  let cur = parentOf(fromChatId);
  while (cur && !ids.includes(cur) && ids.length <= hops) {
    ids.push(cur);
    cur = parentOf(cur);
  }
  const legs: ChainLeg[] = [];
  for (const id of ids.reverse()) {
    const leg = load(id);
    if (leg) legs.push(leg);
  }
  return legs;
}

/** The latest earlier chat of this agent and account that still has its own provider session. Never the chat being left. */
export function returnLeg(legs: readonly ChainLeg[], profileId: string, leavingId: string, kind?: string): ChainLeg | null {
  let found: ChainLeg | null = null;
  for (const leg of legs) {
    if (leg.id === leavingId) continue;
    if (leg.profileId !== profileId) continue;
    if (kind !== undefined && leg.kind !== kind) continue;
    if (!leg.providerSessionId) continue;
    found = leg;
  }
  return found;
}

/** When the earlier session is resumed, only the turns after it. Otherwise the whole chain (a nested pack counts only for the ask after it). */
export function messagesInScope(legs: readonly ChainLeg[], returnId: string | null, resumed: boolean): Message[] {
  if (!resumed || !returnId) return legs.flatMap((l) => l.messages);
  const at = legs.findIndex((l) => l.id === returnId);
  if (at < 0) return legs.flatMap((l) => l.messages);
  return legs.slice(at + 1).flatMap((l) => l.messages);
}

const MENTION = /(?:^|[\s])@(\/[^\n\r]+)/g;

/** Files named on a person's message in this scope (the words after a nested pack, not the pack itself). Missing files are left out. */
export function fileMentions(messages: readonly Message[], exists: (path: string) => boolean, cap = HANDOVER.filesMax): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of messages) {
    if (m.role !== 'user' || m.parentToolUseId !== undefined) continue;
    const raw = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
    for (const match of askOf(raw).matchAll(MENTION)) {
      const path = match[1]!.trim().replace(/%40/g, '@');
      if (path === '' || seen.has(path) || !exists(path)) continue;
      seen.add(path);
      out.push(path);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

export function fileNoteLines(paths: readonly string[]): string[] {
  const out: string[] = [];
  for (const path of paths) {
    out.push(HANDOVER.copy.fileSent(basename(path)));
    out.push(`@${path.replace(/[\r\n]/g, '').replace(/@/g, '%40')}`);
  }
  return out;
}

/** Pictures in scope. A missing file is named and not sent. An agent that accepts pictures receives the file; the others keep the plain "not copied" note. */
export function picturePlan(messages: readonly Message[], accepts: boolean, exists: (path: string) => boolean): { send: string[]; lines: string[]; handled: Set<string> } {
  // IDX-1823: over the cap the NEWEST pictures are kept (the message being handed off always has its own), output stays oldest first.
  const entries: Array<{ path: string; line: string; sendable: boolean }> = [];
  const seen = new Set<string>();
  for (const m of messages) {
    if (m.parentToolUseId !== undefined) continue;
    for (const part of m.parts) {
      if (part.type !== 'image') continue;
      const path = part.path;
      if (!path || seen.has(path)) continue;
      seen.add(path);
      const name = basename(path);
      if (!exists(path)) entries.push({ path, line: HANDOVER.copy.pictureGone(name), sendable: false });
      else if (accepts) entries.push({ path, line: HANDOVER.copy.pictureSent(name), sendable: true });
    }
  }
  let dropOldest = Math.max(0, entries.filter((e) => e.sendable).length - HANDOVER.picturesMax);
  const send: string[] = [];
  const lines: string[] = [];
  const handled = new Set<string>();
  for (const e of entries) {
    if (e.sendable) {
      if (dropOldest > 0) { dropOldest -= 1; continue; }
      send.push(e.path);
    }
    lines.push(e.line);
    handled.add(e.path);
  }
  return { send, lines, handled };
}

/** A CLI's own "you've hit your limit" reply is about the old account, not the work: the next agent is not told it has none left. */
function withoutLimitWords(messages: readonly Message[]): Message[] {
  return messages.map((m) => m.role !== 'assistant' ? m : {
    ...m,
    parts: m.parts.map((p) => p.type === 'text' ? { ...p, text: p.text.split('\n').filter((line) => detectLimitMessage(line, m.ts) === null).join('\n') } : p),
  });
}

export function composeHandoverPack(p: {
  chatId: string;
  title: string;
  cli: string;
  model: string | null;
  transcriptPath: string | null;
  messages: readonly Message[];
  preface: string | null;
  acceptsPictures: boolean;
  exists: (path: string) => boolean;
  state?: readonly string[];
}): { pack: ForkPack; images: string[] } {
  const pictures = picturePlan(p.messages, p.acceptsPictures, p.exists);
  const notes = [...pictures.lines, ...fileNoteLines(fileMentions(p.messages, p.exists))];
  const quoted = withoutLimitWords(p.messages);
  const pack = buildForkPack({
    chatId: p.chatId, title: p.title, cli: p.cli, model: p.model, transcriptPath: p.transcriptPath,
    entries: [], messages: quoted, files: [],
    ...(p.preface ? { preface: p.preface } : {}),
    ...(notes.length > 0 ? { beforeNext: notes } : {}),
    handledPictures: pictures.handled,
    ...(p.state ? { state: p.state } : {}),
  });
  return { pack, images: pictures.send };
}

const cliName = (kind: string): string => CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;

interface LedgerForks { forks(id: string): { parent: { sessionId: string } | null } }

function chainOf(sessions: SessionService, ledger: LedgerForks, fromChatId: string): ChainLeg[] {
  return loadChain(fromChatId, (id) => {
    try { return ledger.forks(id).parent?.sessionId ?? null; } catch { return null; }
  }, (id) => {
    try {
      const s = sessions.get(id);
      return {
        id: s.id, profileId: s.profileId, kind: s.kind,
        ...(s.providerSessionId ? { providerSessionId: s.providerSessionId } : {}),
        messages: sessions.messages(id, { limit: HANDOVER.messages }).messages,
      };
    } catch { return null; }
  });
}

/** What the confirm line counts: the delta when this agent can come back to its own session, otherwise the whole chain. */
export function previewHandoverPack(deps: { sessions: SessionService; ledger: LedgerForks }, fromChatId: string, toProfileId: string, transcriptPath: string | null, state: readonly string[] = []): ForkPack {
  const parent = deps.sessions.get(fromChatId);
  const legs = chainOf(deps.sessions, deps.ledger, fromChatId);
  const leg = returnLeg(legs, toProfileId, fromChatId);
  const resumed = leg !== null && canResumeKind(leg.kind);
  const fallback = leg !== null && !resumed;
  const messages = messagesInScope(legs, leg?.id ?? null, resumed);
  return composeHandoverPack({
    chatId: fromChatId, title: parent.title, cli: cliName(parent.kind), model: parent.model ?? null, transcriptPath,
    messages, state, preface: resumed ? HANDOVER.copy.resumed : fallback ? HANDOVER.copy.fresh : null,
    acceptsPictures: acceptsPictures(leg?.kind ?? parent.kind), exists: existsSync,
  }).pack;
}

const NOTICE = (sessionId: string, ts: number, title: string): Message => ({
  id: `handover-${sessionId}`, sessionId, role: 'system', ts, parts: [{ type: 'notice', kind: 'info', title }],
});

/**
 * Open the next chat in the same folder. When this agent already has a session here, resume it and quote only
 * what it missed. If that resume fails, start a fresh session and say so. Nothing on the earlier chat is deleted.
 */
export async function runHandover(deps: { sessions: SessionService; ledger: LedgerForks }, input: HandoverRequest): Promise<HandoverResult> {
  const parent = deps.sessions.get(input.fromChatId);
  const legs = chainOf(deps.sessions, deps.ledger, input.fromChatId);
  const leg = returnLeg(legs, input.profileId, input.fromChatId, input.kind);
  const tryResume = leg !== null && canResumeKind(input.kind) && !!leg.providerSessionId;
  const session = await deps.sessions.create({
    projectId: parent.projectId, profileId: input.profileId, kind: input.kind, asPicked: input.asPicked !== false,
    ...(input.title ? { title: input.title } : {}),
    continueFrom: input.fromChatId,
    ...(input.model ? { model: input.model } : {}),
    ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
    ...(input.chatOptions ? { chatOptions: input.chatOptions } : {}),
    ...(tryResume && leg?.providerSessionId ? { resumeProvider: { providerSessionId: leg.providerSessionId, fromSessionId: leg.id } } : {}),
  });
  const note = deps.sessions.takeHandoverNote(session.id);
  if (session.status === 'error') throw new Error(session.lastError ?? HANDOVER.copy.startFailed);
  const resumed = note?.resumed === true;
  const fallback = resumed ? false : tryResume ? true : leg !== null;
  const preface = resumed ? HANDOVER.copy.resumed : fallback ? HANDOVER.copy.fresh : null;
  let transcriptPath: string | null = null;
  try { transcriptPath = (await deps.sessions.recap(input.fromChatId)).transcriptPath; } catch { transcriptPath = null; }
  const { pack, images } = composeHandoverPack({
    chatId: input.fromChatId, title: parent.title, cli: cliName(parent.kind), model: parent.model ?? null, transcriptPath,
    messages: messagesInScope(legs, leg?.id ?? null, resumed),
    preface, acceptsPictures: acceptsPictures(input.kind), exists: existsSync, state: await deps.sessions.fileState(input.fromChatId),
  });
  deps.sessions.keepCarried(session.id, { text: pack.text, images, ...(input.replaces ? { replaces: input.fromChatId, at: session.createdAt } : {}) });
  if (fallback && preface) deps.sessions.addRow(session.id, NOTICE(session.id, session.createdAt, preface));
  return { session: deps.sessions.get(session.id), pack, images, resumed, fallback: fallback ? preface : null };
}

/**
 * `childId` carries on `parentId`'s work: both chats show the link, and the old one does not start again by itself (a limit reset or a
 * passing-error retry would have two chats doing the same thing). Every hand-off goes through here.
 */
export function linkContinued(deps: { sessions: SessionService; ledger: { linkFork(parentId: string, childId: string): void }; resume?: Pick<LimitResumeService, 'list' | 'clear'> | undefined }, parentId: string, childId: string): void {
  deps.ledger.linkFork(parentId, childId);
  deps.sessions.passing.cancel(parentId);
  if (!deps.resume?.list().some((r) => r.sessionId === parentId && r.state === 'waiting')) return;
  deps.resume.clear(parentId);
  const child = deps.sessions.get(childId);
  deps.sessions.addRow(parentId, { id: `continued-${childId}`, sessionId: parentId, role: 'system', ts: child.createdAt, parts: [{ type: 'notice', kind: 'info', title: HANDOVER.copy.noRestart(child.title) }] });
}
