import { z } from 'zod';
import { EffortId, Id, ProjectId, SessionKind } from './entities.js';

/** IDX-729: orchestration. Children are ordinary chats; this adds the link, the queue and the board. */
export const OrchChildState = z.enum(['queued', 'working', 'needs_you', 'done', 'failed', 'stuck', 'stopped']);
export type OrchChildState = z.infer<typeof OrchChildState>;

/** One file a worker changed, against the commit its copy started from. */
export const OrchWorkFile = z.object({ path: z.string(), status: z.enum(['added', 'modified', 'deleted', 'renamed']) }).strict();
export type OrchWorkFile = z.infer<typeof OrchWorkFile>;

/** The result a finished child leaves (and the main chat's summary card shows). Quoted from the child's own rows, never written by a model. */
export const OrchResult = z.object({
  outcome: z.enum(['done', 'failed', 'stopped']),
  text: z.string(),
  filesChanged: z.number().int().nonnegative(),
  error: z.string().optional(),
  finishedAt: z.number().int(),
  /** Where the work is: the worker's branch and folder, the commit its copy started from, and the files it changed against that commit. */
  branch: z.string().optional(),
  folder: z.string().optional(),
  base: z.string().optional(),
  files: z.array(OrchWorkFile).max(500).optional(),
  /** Set once the branch was merged into the lead's folder. */
  broughtIn: z.object({ at: z.number().int(), files: z.array(z.string()).max(500), copyRemoved: z.boolean() }).strict().optional(),
}).strict();
export type OrchResult = z.infer<typeof OrchResult>;

export const OrchRow = z.object({
  childId: Id,
  /** The child's chat; absent while it waits in the queue. */
  sessionId: Id.optional(),
  mainId: Id,
  task: z.string(),
  cli: SessionKind,
  profileId: z.string(),
  model: z.string().nullable(),
  state: OrchChildState,
  createdAt: z.number().int(),
  startedAt: z.number().int().nullable(),
  finishedAt: z.number().int().nullable(),
  lastLine: z.string(),
  /** Queued: how many are ahead. */
  ahead: z.number().int().nonnegative().optional(),
  /** ticket 1919: queued only because this Mac is full. */
  waitingRoom: z.boolean().optional(),
  /** Tokens as the CLI reported them for this child; absent = not reported (never 0). */
  tokens: z.number().int().nonnegative().optional(),
  /** Why the account differs from the one asked for (quota gate), in words. */
  note: z.string().optional(),
  result: OrchResult.optional(),
  /** What the worker is doing now, in plain words. Absent when it is not working. */
  doing: z.string().optional(),
  /** IDX-1574: tokens in and out as the CLI reported them for this worker; absent = not reported (never 0). */
  tokensIn: z.number().int().nonnegative().optional(),
  tokensOut: z.number().int().nonnegative().optional(),
  /** IDX-1574: tool steps counted in the newest rows read for this worker; absent = none seen. */
  steps: z.number().int().nonnegative().optional(),
  /** IDX-1574: the worker chat's last event time. Absent while it waits in the queue. */
  lastActivityAt: z.number().int().optional(),
  /** IDX-1574: the effort the worker's chat runs with, when it has one set. */
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  /** IDX-1574: tool steps that failed in a row at the end of its current turn (the Supervisor's own count). Absent = none. */
  failedRun: z.number().int().positive().optional(),
}).strict();
export type OrchRow = z.infer<typeof OrchRow>;

export const OrchBoard = z.object({
  mainId: Id,
  perMain: z.number().int().positive(),
  rows: z.array(OrchRow),
  /** Sum of the tokens the children reported; null when none reported any. */
  tokens: z.number().int().nonnegative().nullable(),
  /** The per-chat switch. Absent on an old board means on. */
  leadOn: z.boolean().optional(),
  /** tools: this agent can start workers itself. hand: only the Hand button can. */
  via: z.enum(['tools', 'hand']).optional(),
  /** Why this agent cannot start workers itself, when via is hand. */
  cannot: z.string().nullable().optional(),
  /** This chat is itself a worker, so it cannot lead. */
  child: z.boolean().optional(),
}).strict();
export type OrchBoard = z.infer<typeof OrchBoard>;

export const OrchDelegateParams = z.object({
  mainId: Id,
  task: z.string(),
  cli: SessionKind,
  profileId: Id.optional(),
  model: z.string().min(1).optional(),
  /** The person's click on "Start on this account anyway". */
  confirmQuota: z.boolean().optional(),
  /** The person's click on a metered (billed per token) account. */
  allowMetered: z.boolean().optional(),
  /** IDX-1587: a work item the worker joins as owner when its chat starts (a master chat's workers; absent = the app adds one). */
  itemId: Id.optional(),
  /** IDX-1587 (hand-off): what the lead chose for the worker. The host clamps `mode` (never above the lead's own and the person's default). `images` / `files` are stored files the host already took from the lead chat's own attachments. */
  effort: EffortId.optional(),
  mode: z.string().min(1).max(40).optional(),
  images: z.array(z.string().min(1).max(4096)).max(20).optional(),
  files: z.array(z.string().min(1).max(4096)).max(20).optional(),
}).strict();
export type OrchDelegateParams = z.infer<typeof OrchDelegateParams>;

/** Started / queued, or the question the person must answer first (nothing was started). */
export const OrchDelegateResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('started'), row: OrchRow }).strict(),
  z.object({ status: z.literal('queued'), row: OrchRow }).strict(),
  z.object({
    status: z.literal('ask'),
    reason: z.enum(['quota', 'metered']),
    profileId: z.string(),
    message: z.string(),
    window: z.string().optional(),
    percent: z.number().optional(),
  }).strict(),
]);
export type OrchDelegateResult = z.infer<typeof OrchDelegateResult>;

/** Bringing a worker's branch into the lead's folder: merged files, or why nothing changed (conflicts name their files). Nothing is pushed. */
export const OrchBringIn = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), branch: z.string(), files: z.array(z.string()), alreadyIn: z.boolean(), copyRemoved: z.boolean(), message: z.string(), uncommitted: z.boolean().optional() }).strict(),
  z.object({ ok: z.literal(false), reason: z.enum(['conflict', 'dirty', 'protected', 'working', 'nowork', 'busy', 'failed']), files: z.array(z.string()), message: z.string(), offerUncommitted: z.boolean().optional() }).strict(),
]);
export type OrchBringIn = z.infer<typeof OrchBringIn>;

/** A worker the inbox can show: queued, or already needing you. Working and finished stay off this list. */
export const OrchWaitingRow = z.object({
  childId: Id,
  mainId: Id,
  sessionId: Id.optional(),
  projectId: ProjectId,
  task: z.string(),
  state: z.enum(['queued', 'needs_you']),
  createdAt: z.number().int(),
  ahead: z.number().int().nonnegative().optional(),
}).strict();
export type OrchWaitingRow = z.infer<typeof OrchWaitingRow>;

/** Which chat is a worker of which lead. Started workers only (a queued one has no chat yet). The sidebar nests rows from this. */
export const OrchLink = z.object({ childId: Id, mainId: Id, sessionId: Id, /** The task as the person wrote it, on one line (the chat's title is cut shorter). */ task: z.string().max(600).optional() }).strict();
export type OrchLink = z.infer<typeof OrchLink>;
export const OrchLinks = z.object({ rows: z.array(OrchLink).max(2000) }).strict();
export type OrchLinks = z.infer<typeof OrchLinks>;

export const OrchWaiting = z.object({ rows: z.array(OrchWaitingRow).max(200) }).strict();
export type OrchWaiting = z.infer<typeof OrchWaiting>;
