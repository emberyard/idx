import { RESTART_RESUME, type RestartHeld } from '@idx/protocol/config';
import type { HostSettings, Message, PermissionMode, Session } from '@idx/protocol/schemas';

/**
 * IDX-422: pure rules for "Interrupted by restart". The snapshot itself is the database: a chat's status is written on every
 * transition (SQLite, atomic), the windows table holds the project strip, order and the chat in front. What was missing was the
 * decision, made at launch / quit, of which chats were cut off, and the safe way to carry them on.
 */
export type InterruptKind = 'working' | 'waiting';

/** Where a chat's transcript stands: a finished reply (or a notice such as "Stopped by you"), a tool call with no result, or a prompt with no reply. */
export type TranscriptTail = 'complete' | 'tool-pending' | 'user-unanswered' | 'thought-only' | 'empty';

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
  // IDX-1605: a turn whose only output so far is a thought was cut off too (no text, no tool call): it is not a finished reply.
  if (last.role === 'assistant' && last.parts.length > 0 && last.parts.every((p) => p.type === 'thinking')) return 'thought-only';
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
  if ((i.tail === 'tool-pending' || i.tail === 'user-unanswered' || i.tail === 'thought-only') && i.now - s.lastEventAt <= RESTART_RESUME.transcriptWindowMs) return 'working';
  return null;
}

/** Per-project choice first, else Settings. Ticket 1382: absent everywhere = on; a stored explicit Off (global or per project) stays off. */
export function autoContinueOn(settings: Pick<HostSettings, 'autoContinueInterrupted' | 'autoContinueByProject'>, projectId: string): boolean {
  const own = settings.autoContinueByProject?.[projectId];
  return own ?? settings.autoContinueInterrupted !== false;
}

export interface AutoInput {
  settings: Pick<HostSettings, 'autoContinueInterrupted' | 'autoContinueByProject'>;
  session: Pick<Session, 'projectId' | 'permissionMode' | 'restartInterrupt'>;
}

/**
 * Whether the app may send the restart note by itself. Only a chat that was WORKING (never one that was waiting on an approval
 * or an answer). Ticket 1382: every permission mode, Run without asking and Auto included, follows the same switch: the per-project
 * opt-in those two needed was an extra step the owner does not want. A per-project Off still wins.
 */
export function mayAutoContinue({ settings, session }: AutoInput): boolean {
  if (session.restartInterrupt?.was !== 'working' || session.restartInterrupt.endless) return false;
  return autoContinueOn(settings, session.projectId);
}

/** Ticket 1382: the transcript's last real row is the person's own Stop ("Stopped by you"); the restart line itself does not count. */
export function stoppedByUser(messages: readonly Message[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.parentToolUseId !== undefined || m.queued === true) continue;
    if (m.role === 'system' && m.parts.some((p) => p.type === 'notice' && p.kind === 'restarted')) continue;
    if (m.parts.length > 0 && m.parts.every((p) => ['context', 'task', 'worked', 'usage', 'files_changed'].includes(p.type))) continue;
    return m.role === 'system' && m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped');
  }
  return false;
}

/** Launch times kept for the crash-loop check: the ones inside the window, plus this launch. */
export function noteLaunch(stored: readonly number[], now: number): number[] {
  return [...stored.filter((t) => now - t >= 0 && now - t <= RESTART_RESUME.loop.launchWindowMs), now];
}

/** More than `maxLaunches` starts inside the window: the app is restarting over and over. */
export const crashLoop = (launches: readonly number[]): boolean => launches.length > RESTART_RESUME.loop.maxLaunches;

/** One chat's run of auto-continues: how many in a row, and when the last one was sent. */
export interface AutoRun { n: number; since: number }

/**
 * A step the agent completed at or after `since`: a stored reply row (partial ones are never stored) whose tool calls, if any, all got
 * their result. A tool call left open by the restart is not a completed step.
 */
export function progressSince(messages: readonly Message[], since: number): boolean {
  const results = new Set<string>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') results.add(p.id);
  return messages.some((m) => m.role === 'assistant' && m.parentToolUseId === undefined && m.ts >= since
    && m.parts.every((p) => p.type !== 'tool_use' || results.has(p.id)));
}

/** What carrying a chat on by itself is up against, in the order the line under the chat names it. Null = carry on. */
export interface HeldInput {
  on: boolean;
  session: Pick<Session, 'restartInterrupt' | 'lastEventAt'>;
  now: number;
  stopped: boolean;
  appLoop: boolean;
  run: AutoRun | undefined;
  progress: boolean;
}

export function heldReason(i: HeldInput): RestartHeld | null {
  const mark = i.session.restartInterrupt;
  if (mark?.was !== 'working') return null; // a waiting chat is asked again; it is never carried on
  if (!i.on) return 'off';
  if (i.stopped) return 'stopped';
  if (i.now - (mark.last ?? i.session.lastEventAt) > RESTART_RESUME.autoContinueWindowMs) return 'stale';
  if (i.appLoop) return 'app-loop';
  if (i.run && !i.progress && i.run.n >= RESTART_RESUME.loop.maxAutoWithoutStep) return 'chat-loop';
  return null;
}

/**
 * Ticket 1382: per agent, what a restart allows. `resume` = the conversation is reopened (the next send carries it on); `type` = the app may
 * send the note into it. Chat view: every agent whose driver reopens a saved chat (Claude, Codex, Gemini and Antigravity over ACP,
 * Grok, Cursor, Kimi, OpenCode, added ACP agents that advertise loadSession). DeepSeek Harness has no resume (its config says 'none').
 * Terminal: Claude has hooks (the note is typed once SessionStart arrives); Gemini, Grok, Cursor and the rest re-run their own resume and
 * nothing is typed; Antigravity is resumed only.
 */
export function restartAbility(s: Pick<Session, 'kind' | 'handoff'>, o: { antigravity: boolean }): { resume: boolean; type: boolean; held?: RestartHeld } {
  if (s.kind === 'shell') return { resume: false, type: false };
  if (o.antigravity) return { resume: true, type: false, held: 'antigravity' };
  if (s.kind === 'dsh') return { resume: false, type: false, held: 'no-resume' };
  if (s.handoff) return s.kind === 'claude' ? { resume: true, type: true } : { resume: true, type: false, held: 'terminal' };
  return { resume: true, type: true };
}

/** IDX-1644: a helper or background job of a chat, kept so a restart can name what it cut off. Name and time only. */
export interface CutTask { name: string; kind: 'helper' | 'job'; startedAt: number | null; /** A server or watcher that never finishes by itself. */ endless?: true; /** 'running' = a detached job whose process survived; absent = it died with the restart. */ state?: 'running' }

export function parseCutTasks(raw: string | undefined): CutTask[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is CutTask => typeof x === 'object' && x !== null && typeof (x as CutTask).name === 'string' && ((x as CutTask).kind === 'helper' || (x as CutTask).kind === 'job'));
  } catch { return []; }
}

/** The last thing the person typed (not a restart note, not a command), for the note to name the task. */
export function lastUserTask(messages: readonly Message[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user' || m.parentToolUseId !== undefined || m.queued === true || m.parts.some((p) => p.type === 'tool_result')) continue;
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('').trim();
    if (text === '' || text.startsWith('/') || text.startsWith(RESTART_RESUME.noteStart)) continue;
    return text;
  }
  return undefined;
}

/** The restart note, with short blocks naming the helpers and jobs a restart cut off, and the jobs that survived. Neither: the note is unchanged. */
export function restartNoteFor(cut: readonly CutTask[], lastUserText?: string): string {
  const { maxNames, nameChars } = RESTART_RESUME.cutTasks;
  const clean = (list: readonly CutTask[]): string[] => list.slice(0, maxNames).map((t) => t.name.replace(/\s+/g, ' ').trim().slice(0, nameChars)).filter((n) => n !== '');
  const dead = cut.filter((t) => t.state !== 'running');
  const alive = cut.filter((t) => t.state === 'running');
  const task = (lastUserText ?? '').replace(/\s+/g, ' ').trim();
  const cutAt = RESTART_RESUME.taskChars;
  const quote = task.length > cutAt ? `${task.slice(0, cutAt).trimEnd()}…` : task;
  const parts: string[] = [quote === '' ? RESTART_RESUME.note : RESTART_RESUME.noteForTask(quote)];
  const dn = clean(dead);
  if (dn.length > 0) parts.push(RESTART_RESUME.cutTasks.block(dn, dead.length - dn.length));
  const an = clean(alive);
  if (an.length > 0) parts.push(RESTART_RESUME.cutTasks.runningBlock(an, alive.length - an.length));
  return parts.join(' ');
}

/** IDX-1644: whether a chat held for this reason becomes a Needs you item (everything except switched off, stopped by you, or waiting for a limit reset). */
export const heldNeedsYou = (held: RestartHeld | undefined): held is RestartHeld => held !== undefined && !RESTART_RESUME.needsYouSkip.includes(held);
