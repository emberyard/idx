import { z } from 'zod';
import { CONTEXT_REVIEW } from '../config.js';
import { Id, ProjectId } from './entities.js';

/** Ticket 757 slice 2. A rule flag on a compaction summary or a hand-off pack. */
export const ContextReviewFlag = z.object({
  kind: z.enum(['missing-path', 'newer-note', 'decision-after']),
  detail: z.string().min(1).max(500),
}).strict();
export type ContextReviewFlag = z.infer<typeof ContextReviewFlag>;

export const ContextReviewParams = z.object({
  projectId: ProjectId,
  /** Chat whose memory lines are compared. The open chat, or the parent of a fork draft. */
  chatId: Id.optional(),
  text: z.string().max(CONTEXT_REVIEW.textMax),
  /** When the summary or pack was written. Newer memory lines are strictly after this. */
  at: z.number().int().nonnegative(),
  /** True for a compaction summary. The decision-after rule runs only then. */
  compaction: z.boolean(),
}).strict();
export type ContextReviewParams = z.infer<typeof ContextReviewParams>;

export const ContextReviewResult = z.object({
  flags: z.array(ContextReviewFlag).max(CONTEXT_REVIEW.flagMax),
}).strict();
export type ContextReviewResult = z.infer<typeof ContextReviewResult>;
