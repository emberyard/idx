import { z } from 'zod';

/** IDX-597: Try it N ways. Wire shapes of a run, its lanes and the compare view. */

export const CompareMode = z.enum(['code', 'research']);
export type CompareMode = z.infer<typeof CompareMode>;

/** One lane the person asks for: which CLI / account / model. Everything optional falls back to what a new chat in that project would use. */
export const CompareLaneSpec = z.object({
  kind: z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode']).optional(),
  profileId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  meteredConsent: z.boolean().optional(),
});
export type CompareLaneSpec = z.infer<typeof CompareLaneSpec>;

export const CompareStartParams = z.object({
  projectId: z.string().min(1),
  task: z.string().min(1),
  mode: CompareMode,
  lanes: z.array(CompareLaneSpec).min(2).max(4),
  installCommand: z.string().optional(),
  testCommand: z.string().optional(),
});
export type CompareStartParams = z.infer<typeof CompareStartParams>;

export const CompareLaneState = z.enum(['active', 'kept', 'discarded', 'archived']);

export const CompareLane = z.object({
  n: z.number().int().positive(),
  sessionId: z.string(),
  title: z.string(),
  kind: z.string(),
  model: z.string().nullable(),
  /** Code mode: where the copy lives (null once removed) and its branch. */
  worktree: z.string().nullable(),
  branch: z.string().nullable(),
  port: z.number().int().nullable(),
  state: CompareLaneState,
  /** The chat's own status; null if the chat is gone. */
  status: z.enum(['idle', 'working', 'needs_you', 'done', 'error']).nullable(),
  /** The last assistant answer, verbatim (research compares these). null = none yet. */
  answer: z.string().nullable(),
  /** Code mode only; null = not measured (never 0). */
  diff: z.object({ files: z.number().int(), added: z.number().int(), removed: z.number().int(), deleted: z.number().int(), paths: z.array(z.string()) }).nullable(),
  tests: z.object({ state: z.enum(['none', 'running', 'passed', 'failed']), exitCode: z.number().int().nullable(), tail: z.string(), ms: z.number().nullable() }),
  installError: z.string().nullable(),
  /** From the chat's measured turns. Absent = not reported. */
  ms: z.number().nullable(),
  costUsd: z.number().nullable(),
  outTokens: z.number().nullable(),
  risks: z.array(z.string()),
});
export type CompareLane = z.infer<typeof CompareLane>;

export const CompareRun = z.object({
  id: z.string(),
  projectId: z.string(),
  mode: CompareMode,
  task: z.string(),
  baseSha: z.string().nullable(),
  createdAt: z.number(),
  testCommand: z.string().nullable(),
  keptLane: z.number().int().nullable(),
  lanes: z.array(CompareLane),
  /** Sentences most lanes say (plain word overlap) and sentences only one lane says. */
  agree: z.array(z.string()),
  differ: z.array(z.object({ n: z.number().int(), text: z.string() })),
});
export type CompareRun = z.infer<typeof CompareRun>;

export const CompareListResult = z.object({
  enabled: z.boolean(),
  runs: z.array(z.object({ id: z.string(), projectId: z.string(), mode: CompareMode, task: z.string(), createdAt: z.number(), lanes: z.number().int(), keptLane: z.number().int().nullable() })),
});
export type CompareListResult = z.infer<typeof CompareListResult>;
