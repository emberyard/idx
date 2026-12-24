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
  /** The name the model picker writes for this agent. */
  label: z.string().min(1).max(200).optional(),
});
export type CompareLaneSpec = z.infer<typeof CompareLaneSpec>;

export const CompareStartParams = z.object({
  projectId: z.string().min(1),
  task: z.string().min(1),
  mode: CompareMode,
  lanes: z.array(CompareLaneSpec).min(2).max(6),
  installCommand: z.string().optional(),
  testCommand: z.string().optional(),
  /** The chat this try was started from, when there is one. */
  sourceSessionId: z.string().min(1).optional(),
});
export type CompareStartParams = z.infer<typeof CompareStartParams>;

export const CompareLaneState = z.enum(['active', 'kept', 'discarded', 'archived']);

export const CompareLane = z.object({
  n: z.number().int().positive(),
  sessionId: z.string(),
  title: z.string(),
  /** The name the model picker wrote. Absent on older hosts. */
  label: z.string().max(200).optional(),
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
  /** Waiting for a free slot. Absent on older hosts. */
  queued: z.boolean().optional(),
  /** ticket 1919: queued only because this Mac is full. */
  waitingRoom: z.boolean().optional(),
  /** Stopped before it finished. Absent on older hosts. */
  halted: z.boolean().optional(),
  /** First sentence of the answer, when there is one. */
  summary: z.string().nullable().optional(),
  /** Where a dev server for this lane would be, when the project has one. Nothing is started. */
  previewUrl: z.string().nullable().optional(),
});
export type CompareLane = z.infer<typeof CompareLane>;

export const CompareRun = z.object({
  id: z.string(),
  projectId: z.string(),
  mode: CompareMode,
  task: z.string(),
  /** The chat this try was started from. Absent on older hosts. */
  sourceSessionId: z.string().nullable().optional(),
  baseSha: z.string().nullable(),
  createdAt: z.number(),
  testCommand: z.string().nullable(),
  keptLane: z.number().int().nullable(),
  lanes: z.array(CompareLane),
  /** Sentences most lanes say (plain word overlap) and sentences only one lane says. */
  agree: z.array(z.string()),
  differ: z.array(z.object({ n: z.number().int(), text: z.string() })),
  /** The try was archived. Absent on older hosts. */
  archived: z.boolean().optional(),
  /** `pnpm run dev` (or start) when the project has one. Nothing is started. */
  devCommand: z.string().nullable().optional(),
  /** A test script was found and no test command was typed. */
  testDetected: z.boolean().optional(),
  /** What bringing the winner in said, when that has happened. */
  broughtIn: z.string().nullable().optional(),
  /** Only on the answer to Keep: run `n` was not applied (protected branch); it can be applied as unsaved changes. */
  applyOffer: z.object({ n: z.number().int(), message: z.string() }).strict().optional(),
});
export type CompareRun = z.infer<typeof CompareRun>;

export const CompareListResult = z.object({
  enabled: z.boolean(),
  runs: z.array(z.object({
    id: z.string(), projectId: z.string(), mode: CompareMode, task: z.string(), createdAt: z.number(), lanes: z.number().int(), keptLane: z.number().int().nullable(),
    archived: z.boolean().optional(),
    /** Lane chat ids, so the sidebar can hide them. Absent on older hosts. */
    laneSessionIds: z.array(z.string()).optional(),
    /** True when any lane is waiting for the person. Absent on older hosts. */
    needsYou: z.boolean().optional(),
  })),
});
export type CompareListResult = z.infer<typeof CompareListResult>;

/** What Clean up removed. Copies are worktrees; branches are the lane branches that went with them. */
export const CompareCleanupResult = z.object({
  branches: z.number().int(),
  copies: z.number().int(),
  archived: z.number().int(),
});
export type CompareCleanupResult = z.infer<typeof CompareCleanupResult>;
