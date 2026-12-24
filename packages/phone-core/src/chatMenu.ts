import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { ALL_CHATS, CHAT_ACTIONS } from '@idx/protocol/config';
import type { ChatResult, Message, Session } from '@idx/protocol/schemas';

/**
 * IDX-1592 (phone mocks area 3 and 5): the chat menu and the read-only Details sheet, as plain logic.
 * Names come from the Mac's tables (`CHAT_ACTIONS`; `ALL_CHATS` for Restore), so the phone never spells its own.
 */
export type ChatMenuId = 'pin' | 'rename' | 'copyAnswer' | 'archive' | 'stop';
export interface ChatMenuItem { id: ChatMenuId; label: string; danger?: boolean; disabled?: string | undefined }

export interface ChatMenuFacts {
  pinned: boolean;
  archived: boolean;
  working: boolean;
  hasAnswer: boolean;
  /** The Mac answers the new calls (Rename, Pin, Bring back). False = those rows stay, dimmed, with the reason. */
  macSupports: boolean;
  macOldReason: string;
  noAnswerReason: string;
}

/** Order as in the approved mock: Pin, Rename, Copy last answer · Archive / Restore · Stop. Stop only while the chat works. */
export function chatMenuItems(f: ChatMenuFacts): ChatMenuItem[] {
  const old = f.macSupports ? undefined : f.macOldReason;
  const items: ChatMenuItem[] = [
    { id: 'pin', label: f.pinned ? CHAT_ACTIONS.unpin.label : CHAT_ACTIONS.pin.label, disabled: old },
    { id: 'rename', label: CHAT_ACTIONS.rename.label, disabled: old },
    { id: 'copyAnswer', label: CHAT_ACTIONS.copyAnswer.label, disabled: f.hasAnswer ? undefined : f.noAnswerReason },
    // Archive is the Mac's own word for hiding a chat; its undo is Restore, as in All chats. (`bringBack` is Show now: it wakes a chat put off for later.)
    { id: 'archive', label: f.archived ? ALL_CHATS.copy.restore : CHAT_ACTIONS.archive.label, disabled: f.archived ? old : undefined },
  ];
  if (f.working && !f.archived) items.push({ id: 'stop', label: CHAT_ACTIONS.stop.label, danger: true });
  return items;
}

/** The text of the newest assistant message (its text parts joined), or null. */
export function lastAnswerText(messages: readonly Pick<Message, 'role' | 'parts' | 'parentToolUseId'>[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant' || m.parentToolUseId !== undefined) continue;
    const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    if (text) return text;
  }
  return null;
}

const DOC = /\.(png|jpe?g|gif|webp|svg|avif|heic|pdf|mp4|mov|mp3|wav|zip)$/i;
export interface DetailsView {
  files: ReadonlyArray<{ path: string; add: number; del: number }>;
  hiddenFiles: number;
  /** Pictures and documents among the changed files (what the turn made, not code). */
  pictures: readonly string[];
  checks: Array<{ id: string; label: string; ok: boolean | null }>;
  /** The "Open in Changes" target: needs the turn's summary row and snapshots the Mac kept. */
  canOpenChanges: boolean;
}

/** The read-only Details sheet's facts from the turn's result; every part is optional (an older or odd Mac gives less, never a crash). */
export function detailsOf(r: ChatResult | null): DetailsView {
  const list = Array.isArray(r?.files?.list) ? r!.files.list : [];
  const count = typeof r?.files?.count === 'number' ? r.files.count : list.length;
  return {
    files: list,
    hiddenFiles: Math.max(0, count - list.length),
    pictures: list.filter((f) => DOC.test(f.path)).map((f) => f.path),
    // ticket 1918: a check that proves nothing now is listed with its words and no mark (`ok` null).
    checks: [...(r?.detail?.checks ?? []), ...(r?.detail?.unproven ?? []).map((c) => ({ id: c.id, label: CALM_SCREEN.copy.checkUnproven(c.label, c.state), ok: null }))],
    canOpenChanges: !!r?.files?.diff && !!r.summaryId && list.length > 0,
  };
}

export const isArchived = (s: Pick<Session, 'archived'> | undefined | null): boolean => s?.archived === true;
