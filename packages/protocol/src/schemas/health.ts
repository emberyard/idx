import { z } from 'zod';
import { Id } from './entities.js';

/** Ticket 521: Log health. One row per message (digits and ids ignored) in the chosen range. */
export const HealthSummaryParams = z.object({ window: z.enum(['hour', 'day']) }).strict();
export type HealthSummaryParams = z.infer<typeof HealthSummaryParams>;
export const HealthGroupSchema = z.object({
  level: z.enum(['warn', 'error']),
  message: z.string(),
  count: z.number().int().positive(),
  firstTs: z.number(),
  lastTs: z.number(),
  explanation: z.string().nullable(),
}).strict();
export const HealthSummary = z.object({ window: z.enum(['hour', 'day']), now: z.number(), groups: z.array(HealthGroupSchema) }).strict();
export type HealthSummary = z.infer<typeof HealthSummary>;

/** `health.notice`: a warning or error repeated past the threshold. Sent once per message per cooldown; the window decides whether to show it. */
export const HealthNotice = z.object({ level: z.enum(['warn', 'error']), message: z.string(), count: z.number().int().positive(), explanation: z.string().nullable() }).strict();
export type HealthNotice = z.infer<typeof HealthNotice>;

/** Ticket 521: one chat's timeline. Names and times only: never a prompt, an answer, a command or a path. */
export const TimelineEvent = z.object({
  ts: z.number(),
  kind: z.enum(['start', 'turn', 'turn_end', 'tool_failure', 'approval', 'wait']),
  /** The tool's name, or the model; absent when none. */
  subject: z.string().optional(),
  /** Duration in ms (turn_end, wait). */
  durationMs: z.number().nonnegative().optional(),
  /** Approval outcome (`allow`, `deny`, `always`, `cancelled`) or `pending`; a wait's end cause. */
  outcome: z.string().optional(),
}).strict();
export type TimelineEvent = z.infer<typeof TimelineEvent>;
export const ChatTimeline = z.object({ sessionId: Id, events: z.array(TimelineEvent), truncated: z.boolean() }).strict();
export type ChatTimeline = z.infer<typeof ChatTimeline>;
