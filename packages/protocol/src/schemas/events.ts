import { z } from 'zod';
import { KEEP_AWAKE } from '../config.js';
import { AccountUsage, Activity, Attention, AttentionKind, AppWindow, FsChange, HostSettings, Id, LiveUsage, Message, Permission, PhoneRemoteStatus, PhoneState, Profile, Project, ProjectId, SecretsStatus, Session, SessionStatus, StopInfo, View } from './entities.js';
import { ModelPicks } from './model-picks.js';
import { SafetyPrefsSnapshot } from './safety.js';
import { LabsSnapshot } from './labs.js';
import { Snooze } from './snooze.js';
import { WorkChanged } from './work.js';
import { ChatAgentProc } from './chat-agents.js';
import { LimitResume } from './limit-resume.js';
import { AgentUpdatesState } from './agent-updates.js';
import { HealthNotice } from './health.js';
import { Lesson } from './lessons.js';
import { ContextChanged } from './context.js';
import { SupervisorFlag, SupervisorStuck } from '../supervisor.js';
import { RunFlag } from '../run-watch.js';
import { PrEvent } from './review.js';
import { BrowserDriveEvent } from '../browser-drive.js';

/**
 * Payload of `session.event`. `message` is an upsert keyed by message id (streaming re-sends);
 * `permission` is an upsert keyed by permission id (a resolved one carries `resolvedAs`).
 */
export const SessionEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), message: Message }),
  z.object({ type: z.literal('delta'), messageId: Id, kind: z.enum(['text', 'thinking']), text: z.string() }),
  z.object({ type: z.literal('permission'), permission: Permission }),
  z.object({ type: z.literal('status'), status: SessionStatus, attention: AttentionKind.optional(), error: z.string().optional(), stop: StopInfo.optional() }),
  z.object({ type: z.literal('session'), session: Session }),
  /** IDX-63: a queued message was withdrawn (cancelled or taken back to edit) before Claude saw it. */
  z.object({ type: z.literal('message_removed'), messageId: Id }),
  /** IDX-63: phone access (Remote Control) of the chat changed. */
  z.object({ type: z.literal('phone'), phone: PhoneState }),
  /**
   * IDX-232: the chat's CLI process started (`live: true`) or ended (`false`). Never persisted: the host's live set is the truth
   * (`session.liveIds` reads it). `why` names a stop the host chose (`idle`, `over the cap`, `chat closed`, `stopped by you`).
   */
  z.object({ type: z.literal('live'), live: z.boolean(), why: z.string().optional() }),
  /** IDX-62: transient activity of a working chat (retrying, compacting); never persisted. */
  z.object({ type: z.literal('activity'), activity: Activity }),
  /** IDX-1886: the CLI says the chat's turn is still going (a long tool's heartbeat). Never persisted, nothing to draw. */
  z.object({ type: z.literal('alive') }),
  /** IDX-404: tokens the CLI has reported so far for the running turn; never persisted, cleared when the chat stops working. */
  z.object({ type: z.literal('turn_usage'), usage: LiveUsage }),
  /** IDX-401: the CLI's predicted next messages for the turn that just ended (Labs: Next-step chips); never persisted, an empty list clears. */
  z.object({ type: z.literal('next_steps'), suggestions: z.array(z.string()) }),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;

/** IDX-699 */
export const KeepAwakeWorkSchema = z.object({ chats: z.number().int().nonnegative(), jobs: z.number().int().nonnegative(), waiting: z.number().int().nonnegative().optional(), mode: z.enum(KEEP_AWAKE.modes), held: z.number().int().nonnegative().optional(), phone: z.boolean().optional() });

export const events = {
  'session.event': z.object({ sessionId: Id, event: SessionEvent }),
  /** ticket 1899: saved messages were changed in place (Hide passwords in stored chats): a window reads the chats it holds again. */
  'chats.rewritten': z.object({}),
  /** `offset` = absolute stream offset of `data`, so a reattaching window drops what its replay already showed. */
  'terminal.data': z.object({ terminalId: Id, offset: z.number().int().nonnegative(), data: z.string() }),
  /** `closed` = a client called terminal.close (exitCode null): every other window attached to it drops the view. */
  'terminal.exit': z.object({
    terminalId: Id, exitCode: z.number().int().nullable(), signal: z.number().int().optional(), closed: z.literal(true).optional(),
  }),
  /** IDX addition: the PTY was resized by some client; every window updates its host-known size from this. */
  'terminal.resized': z.object({ terminalId: Id, cols: z.number().int().positive(), rows: z.number().int().positive() }),
  /** IDX addition: a `claude` started in this terminal wrote its session id. */
  'terminal.claudeSession': z.object({ terminalId: Id, providerSessionId: Id }),
  'attention.changed': z.object({ items: z.array(Attention) }),
  /**
   * IDX-1883: a chat finished what the person asked (at most one per message they sent, after its helpers and jobs ended). `body` is the
   * reply's first sentence, for the Mac's notice only (never sent to a phone). `tookMs` = since that message.
   */
  'chat.finished': z.object({ sessionId: Id, projectId: ProjectId, body: z.string(), tookMs: z.number().nonnegative() }),
  /** Ticket 1916: a scheduled run did not end well (did not run, skipped, stopped, paused). `body` carries the reason, for the Mac only. */
  'schedules.notice': z.object({ scheduleId: Id, projectId: ProjectId, sessionId: Id.nullable(), alert: z.enum(['failed', 'skipped', 'stopped', 'paused']), title: z.string(), body: z.string() }),
  /** IDX-1166: a chat's pull request or its checks changed (pushed by the host's poller; windows and phones never poll). */
  pr: PrEvent,
  /** IDX-698: the snoozed chats changed (snoozed, woken by time or reply, or Wake now). */
  'snooze.changed': z.object({ items: z.array(Snooze) }),
  /** IDX-1587: an item of the work list, a link or a derived state changed (folded: at most one event per `MASTER_CHAT.changedDebounceMs`). */
  'work.changed': WorkChanged,
  /** IDX-1399: the programs the chats started on their own changed (found, status line, ended). */
  'chatAgents.changed': z.object({ items: z.array(ChatAgentProc) }),
  /** IDX-897: the chats set to continue at their limit reset changed (armed, sent, stopped, cancelled). */
  'limitResume.changed': z.object({ items: z.array(LimitResume) }),
  'passingRetry.changed': z.object({ items: z.array(z.object({ sessionId: z.string(), at: z.number() })) }),
  /** Ticket 1382: after a launch, the chats that carried on by themselves (one notice per launch). */
  /** IDX-1765: the list of chats the restart cut off changed (a new restart, a row settled or dismissed); a window that shows it reads `restart.cutOff` again. */
  'restart.cutOffChanged': z.object({ at: z.number() }),
  'restart.carriedOn': z.object({ sessionIds: z.array(Id), at: z.number() }),
  /** IDX-1113: the agent updates changed (found, running, done, failed). */
  'agentUpdates.changed': z.object({ state: AgentUpdatesState }),
  /** IDX-1446: memory pressure is critical and the agents running fill the limit; another one is starting (once per cooldown). */
  'memory.low': z.object({ agents: z.number().int().nonnegative(), maxLive: z.number().int().positive() }),
  /** ticket 1867: free disk space is under a threshold (sent again at each check while it stays low; a window shows it once). */
  'disk.low': z.object({ level: z.enum(['low', 'very-low']), freeBytes: z.number().nonnegative(), appBytes: z.number().nonnegative().nullable(), parts: z.array(z.object({ label: z.string(), bytes: z.number().nonnegative() })) }),
  /** ticket 1933: the copies of agents' chat files reached their size limit (sent after each pass; a window shows it once per limit). */
  'usage.archiveFull': z.object({ line: z.string(), capBytes: z.number().positive() }),
  /** Ticket 521: a warning or error kept repeating (once per message per cooldown). */
  'health.notice': HealthNotice,
  /** IDX-729: a main chat's children changed (state, queue, result). */
  'orchestration.changed': z.object({ mainId: Id }),
  'lessons.changed': z.object({ lesson: Lesson }),
  /** IDX-699: how much work is running (chats Working, tracked background jobs) and the keep-awake choice. Sent on change, and every KEEP_AWAKE.pollMs while work runs. */
  'power.keepAwake': KeepAwakeWorkSchema,
  'project.changed': z.object({ project: Project }),
  /** IDX-108: an archived project was deleted for good (Settings ▸ Archive ▸ Delete…). */
  'project.removed': z.object({ id: z.string().min(1) }),
  /** `error` is set (with empty `changes`) when the watcher reports a problem, e.g. EACCES on a subfolder. `fallback` (IDX-512, empty `changes`, sent once) = the project is too big to watch fully: folders refresh on open and on window focus. */
  'files.changed': z.object({ root: z.string(), changes: z.array(FsChange), error: z.string().optional(), fallback: z.enum(['budget', 'emfile']).optional() }),
  /** IDX addition (subsystem D): a window's projects or layout changed. */
  'window.changed': z.object({ window: AppWindow }),
  /** IDX-7: a view was popped out or moved (`removed: false`), or docked back / closed (`removed: true`). */
  'view.changed': z.object({ view: View, removed: z.boolean() }),
  /** IDX-34: the secret store was unlocked, refused, or found unavailable. */
  'secrets.changed': SecretsStatus,
  /** IDX-78: an account's usage changed (Claude reported a rate_limit_event). */
  'account.usage': AccountUsage,
  /** IDX-412: a safety pref changed (any window); every window takes the new answer. */
  'safety.changed': SafetyPrefsSnapshot,
  /** IDX-2057: a star or an uncensored mark changed (a window or a phone); everyone takes the new list. */
  'modelPicks.changed': ModelPicks,
  /**
   * IDX-1747: host settings changed (a window, Reset, or a chat through the idx tools). Every window takes `settings` at once. `by` is set
   * only when a chat made the change: the window shows one line with Undo (`mcp.undo` with `changeId`).
   */
  'settings.changed': z.object({ keys: z.array(z.string()), settings: HostSettings, by: z.object({ chatId: z.string(), changeId: z.string() }).optional() }),
  /** IDX-708: a Labs switch moved (any window); every window takes the new answer at once, no restart. */
  'labs.changed': LabsSnapshot,
  /** Ticket 1384: the account list changed on its own (an agent was found or went missing on this Mac). */
  'profiles.changed': z.object({ profiles: z.array(Profile) }),
  /** ticket 506: the Supervisor raised a new flag on a working chat (the app shows one attention note). */
  'supervisor.flag': SupervisorFlag,
  'supervisor.stuck': SupervisorStuck,
  /** IDX-1604: the running list changed (debounced); a window that shows it reads `running.list` again. */
  'running.changed': z.object({ at: z.number() }),
  /** IDX-1604: a new no-owner or token-cap flag (the only two that reach the person). */
  'running.flag': z.object({ id: z.string(), name: z.string(), sessionId: z.string().nullable(), projectId: z.string().nullable(), flag: RunFlag }),
  /** IDX-460: a chat's memory record changed (rebuilt after a turn, or edited); the open "What IDX knows" view reads it again. */
  'context.changed': ContextChanged,
  /** IDX-624: the phone remote changed (a phone paired, connected, left or was removed; settings changed). */
  'phone.changed': PhoneRemoteStatus,
  /** IDX-932: a CLI asked to show this chat (or project) on the Mac; desktop main opens it like a notification click. */
  'ui.openChat': z.object({ projectId: ProjectId, sessionId: Id.optional(), /** ticket 1879: answered by `ui.openChatResult`. */ requestId: Id.optional() }),
  /** Ticket 1791: a chat's idx_sidebar_projects_fold: every window folds (open false) or unfolds (open true) its sidebar project rows, all or only `projectIds`. */
  'ui.sidebarProjectsFold': z.object({ open: z.boolean(), projectIds: z.array(ProjectId).max(500).optional() }),
  /** IDX-1764: a CLI put pictures or files in this chat's message box (never sent); every window adds them to that chat's draft. */
  'ui.chatAttach': z.object({ projectId: ProjectId, sessionId: Id, paths: z.array(z.string().min(1)).min(1).max(20) }),
  /** ticket 1962: a chat's files were copied or written again; an open Outputs page reads the list again. */
  'outputs.changed': z.object({ at: z.number() }),
  /** The host asks the app to open or drive this project's browser. */
  'browser.drive': BrowserDriveEvent,
} as const satisfies Record<string, z.ZodType>;

export type EventName = keyof typeof events;
export type EventPayload<E extends EventName> = z.output<(typeof events)[E]>;

export type TerminalDataEvent = EventPayload<'terminal.data'>;
export type TerminalExitEvent = EventPayload<'terminal.exit'>;
export type TerminalResizedEvent = EventPayload<'terminal.resized'>;
export type TerminalClaudeSessionEvent = EventPayload<'terminal.claudeSession'>;
export type FilesChangedEvent = EventPayload<'files.changed'>;
