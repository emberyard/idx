import { RESTART_RESUME } from '@idx/protocol/config';
import type { HostSettings, Message, PermissionMode, Session } from '@idx/protocol/schemas';

/**
 * IDX-422: pure rules for "Interrupted by restart". The snapshot itself is the database: a chat's status is written on every
 * transition (SQLite, atomic), the windows table holds the project strip, order and the chat in front. What was missing was the
 * decision, made at launch / quit, of which chats were cut off, and the safe way to carry them on.
 */
export type InterruptKind = 'working' | 'waiting';

/** Where a chat's transcript stands: a finished reply (or a notice such as "Stopped by you"), a tool call with no result, or a prompt with no reply. */
export type TranscriptTail = 'complete' | 'tool-pending' | 'user-unanswered' | 'empty';

export function transcriptTail(messages: readonly Message[]): TranscriptTail {
  const own = messages.filter((m) => m.parentToolUseId === undefined);
  const isState = (m: Message): boolean => m.parts.length > 0 && m.parts.every((p) => ['context', 'task', 'worked', 'usage', 'files_changed'].includes(p.type));
  const real = own.filter((m) => !isState(m) && m.queued !== true);
  const last = real[real.length - 1];
  if (!last) return 'empty';
  if (last.role === 'system') return 'complete';
  const resultIds = new Set<string>();
  for (const m of own) for (const p of m.parts) if (p.type === 'tool_result') resultIds.add(p.id);
  if (last.role === 'user') return last.parts.some((p) => p.type === 'tool_result') ? 'tool-pending' : 'user-unanswered';
  if (last.role === 'tool') return 'tool-pending';
  const calls = last.parts.flatMap((p) => (p.type === 'tool_use' ? [p.id] : []));
  return calls.some((id) => !resultIds.has(id)) ? 'tool-pending' : 'complete';
}

export interface ClassifyInput {
  session: Pick<Session, 'status' | 'kind' | 'archived' | 'lastEventAt'>;
  pendingPermissions: number;
  tail: TranscriptTail;
  now: number;
}

/**
 * Which chats a restart cut off. By the status stored at the last write: working = a turn was running; needs_you with an open
 * approval/question = it was waiting (asked again, never answered for the user). By the transcript, for a chat whose status was
 * not written in time (a crash between the last event and the status write): the last entry is a tool call with no result or a
 * prompt with no reply, and the chat was active within `transcriptWindowMs`. Null = not interrupted.
 */
export function classifyInterrupted(i: ClassifyInput): InterruptKind | null {
  const { session: s } = i;
  if (s.archived || s.kind === 'shell') return null;
  if (s.status === 'working') return 'working';
  if (s.status === 'needs_you') return i.pendingPermissions > 0 ? 'waiting' : null;
  if (s.status === 'error') return null;
  if ((i.tail === 'tool-pending' || i.tail === 'user-unanswered') && i.now - s.lastEventAt <= RESTART_RESUME.transcriptWindowMs) return 'working';
  return null;
}

/** Per-project choice first, else Settings. Absent everywhere = off. */
export function autoContinueOn(settings: Pick<HostSettings, 'autoContinueInterrupted' | 'autoContinueByProject'>, projectId: string): boolean {
  const own = settings.autoContinueByProject?.[projectId];
  return own ?? settings.autoContinueInterrupted === true;
}

/** Modes that approve tools without asking the user (Bypass; Auto's judge): auto-continuing them needs the project set to On explicitly (global On is not enough). */
const UNATTENDED_MODES: readonly PermissionMode[] = ['bypass', 'auto'];

export interface AutoInput {
  settings: Pick<HostSettings, 'autoContinueInterrupted' | 'autoContinueByProject'>;
  session: Pick<Session, 'projectId' | 'permissionMode' | 'restartInterrupt'>;
}

/**
 * Whether the app may send the restart note by itself. Only a chat that was WORKING (never one that was waiting on an approval
 * or an answer), and a chat in an unattended mode only when its project is explicitly On.
 */
export function mayAutoContinue({ settings, session }: AutoInput): boolean {
  if (session.restartInterrupt?.was !== 'working') return false;
  if (!autoContinueOn(settings, session.projectId)) return false;
  if (session.permissionMode !== undefined && UNATTENDED_MODES.includes(session.permissionMode)) return settings.autoContinueByProject?.[session.projectId] === true;
  return true;
}
