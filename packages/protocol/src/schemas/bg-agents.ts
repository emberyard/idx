import { z } from 'zod';

/** IDX-236: one background agent as the Claude CLI reports it. Unknown parts are null (never 0, never guessed). */
export const BgAgent = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(['running', 'waiting', 'done', 'failed', 'stopped', 'unknown']),
  startedAt: z.number().nullable(),
  lastLine: z.string().nullable(),
  cwd: z.string().nullable(),
  /** The project whose folder holds `cwd`; null = a folder that is not a project. */
  projectId: z.string().nullable(),
});
export type BgAgent = z.infer<typeof BgAgent>;

export const BgAgentsResult = z.object({
  /** The Labs switch. Off lists nothing and runs nothing. */
  enabled: z.boolean(),
  /** `ok`; `no-cli` = no usable claude; `unreadable` = it timed out, failed or printed something IDX cannot read (the old list is NOT shown as empty). */
  state: z.enum(['ok', 'off', 'no-cli', 'unreadable']),
  agents: z.array(BgAgent),
  /** Entries in the output that had no usable id and were left out. */
  dropped: z.number().int().nonnegative(),
  /** The claude to open an agent with (`claude attach <id>`); null when none was found. */
  claudePath: z.string().nullable(),
  readAt: z.number().nullable(),
  /** Set by `bgAgents.stop`: what happened to the one asked for. */
  stopped: z.enum(['stopped', 'failed', 'not-listed']).optional(),
});
export type BgAgentsResult = z.infer<typeof BgAgentsResult>;

/** IDX-236 phase 2: the last lines of `claude logs <id>`. Off and a missing id run nothing. */
export const BgPeekResult = z.object({
  enabled: z.boolean(),
  state: z.enum(['ok', 'off', 'no-cli', 'unreadable', 'not-listed']),
  id: z.string(),
  lines: z.array(z.string()),
  truncated: z.boolean(),
});
export type BgPeekResult = z.infer<typeof BgPeekResult>;
