import { z } from 'zod';
import { Id, SessionKind } from './entities.js';

/** IDX-729: orchestration. Children are ordinary chats; this adds the link, the queue and the board. */
export const OrchChildState = z.enum(['queued', 'working', 'needs_you', 'done', 'failed', 'stuck', 'stopped']);
export type OrchChildState = z.infer<typeof OrchChildState>;

/** The result a finished child leaves (and the main chat's summary card shows). Quoted from the child's own rows, never written by a model. */
export const OrchResult = z.object({
  outcome: z.enum(['done', 'failed', 'stopped']),
  text: z.string(),
  filesChanged: z.number().int().nonnegative(),
  error: z.string().optional(),
  finishedAt: z.number().int(),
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
  /** Tokens as the CLI reported them for this child; absent = not reported (never 0). */
  tokens: z.number().int().nonnegative().optional(),
  /** Why the account differs from the one asked for (quota gate), in words. */
  note: z.string().optional(),
  result: OrchResult.optional(),
}).strict();
export type OrchRow = z.infer<typeof OrchRow>;

export const OrchBoard = z.object({
  mainId: Id,
  perMain: z.number().int().positive(),
  rows: z.array(OrchRow),
  /** Sum of the tokens the children reported; null when none reported any. */
  tokens: z.number().int().nonnegative().nullable(),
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
