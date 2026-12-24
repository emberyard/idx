import { z } from 'zod';
import { Id } from './entities.js';

/**
 * IDX-1399: a program a chat started outside its own CLI (a detached agent CLI or a job), found by the chat id it inherited. Only the
 * program, its working folder (home as ~), a short redacted prompt start and the last line of its STATUS.log are carried; never its
 * environment or its full arguments. `alive` false = its process is gone (kept for a while as Ended / Finished).
 */
export const ChatAgentProc = z.object({
  sessionId: Id,
  pid: z.number().int().positive(),
  startedAt: z.number(),
  alive: z.boolean(),
  endedAt: z.number().optional(),
  kind: z.enum(['agent', 'job']),
  /** The CLI mark id of an agent CLI (`claude`, `codex`, …). */
  cli: z.string().max(32).optional(),
  model: z.string().max(80).optional(),
  /** The prompt's first words, redacted and cut. */
  prompt: z.string().max(200).optional(),
  /** The program (and, for a job, its command), redacted and cut. */
  program: z.string().max(200),
  /** What the row is called: the prompt start, else the folder name, else the program. */
  name: z.string().max(200),
  folder: z.string().max(1024).optional(),
  /** IDX-1912: a job that serves a folder (`preview`: safe to stop and start again) or an app of its own (`app`: Docker, a bridge). */
  role: z.enum(['preview', 'app', 'program']).optional(),
  statusLine: z.string().max(400).optional(),
  statusAt: z.number().optional(),
  /** The STATUS.log path (absolute), for Open log. */
  statusPath: z.string().max(2048).optional(),
});
export type ChatAgentProc = z.infer<typeof ChatAgentProc>;
