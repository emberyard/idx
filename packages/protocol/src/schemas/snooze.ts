import { z } from 'zod';
import { Id } from './entities.js';

/**
 * IDX-698: a snoozed chat. `wakeAt` is the time it comes back (ms since epoch); null = "Until it replies" (it comes back when its turn
 * ends). `since` is when it was snoozed. One row per chat, kept in the host database, so a restart keeps it.
 */
export const Snooze = z.object({
  sessionId: Id,
  projectId: z.string(),
  wakeAt: z.number().int().nullable(),
  since: z.number().int(),
}).strict();
export type Snooze = z.infer<typeof Snooze>;
export const SnoozeSetParams = z.object({ sessionId: Id, wakeAt: z.number().int().positive().nullable() }).strict();
export type SnoozeSetParams = z.infer<typeof SnoozeSetParams>;
