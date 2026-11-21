import { z } from 'zod';
import { Id } from './entities.js';

/**
 * IDX-897: a chat set to continue once when its account's usage limit resets. Kept in the host database (`limit_resumes`), so closing
 * the app or restarting the Mac keeps it; the host re-arms it at start. One row per chat.
 *
 * state: `waiting` = the continue is scheduled for `at`; `sent` = it was sent (the row stays until the chat answers or hits the limit
 * again, so a second limit counts as a retry); `stopped` = it will not continue by itself, `reason` says why (in plain words).
 * source: `auto` = the host armed it when the limit was hit (Settings ▸ General); `you` = the person ticked it on the chat.
 */
export const LimitResume = z.object({
  sessionId: Id,
  projectId: z.string(),
  /** The account whose limit it waits for, and its agent (`claude`, `gemini`…). */
  profileId: z.string(),
  kind: z.string(),
  /** The reset time (ms). The continue goes a short grace after it. */
  at: z.number().int(),
  state: z.enum(['waiting', 'sent', 'stopped']),
  source: z.enum(['auto', 'you']),
  /** Continues already sent for this limit (a limit hit again after one counts up, up to a cap). */
  tries: z.number().int().nonnegative(),
  reason: z.string().optional(),
  since: z.number().int(),
}).strict();
export type LimitResume = z.infer<typeof LimitResume>;

export const LimitResumeArmParams = z.object({ sessionId: Id, at: z.number() }).strict();
export type LimitResumeArmParams = z.infer<typeof LimitResumeArmParams>;
