import { z } from 'zod';
import { Id, Timestamp } from './entities.js';

/**
 * Ticket 757 slice 1: one stored reading of a chat's context. Slice 2 and slice 3 import this type.
 * `compactionSummary` is Claude's kept summary text. It is never a transcript row.
 * A null field means that CLI did not report it (never "none").
 */
export const ContextSnapshotSlice = z.object({
  key: z.string().min(1).max(40),
  tokens: z.number().int().nonnegative(),
  /** Names the CLI listed under this slice (a skill, a server, a file path). */
  items: z.array(z.string().min(1).max(500)).max(40).optional(),
});
export type ContextSnapshotSlice = z.infer<typeof ContextSnapshotSlice>;

export const ContextSnapshotFile = z.object({
  path: z.string().min(1).max(500),
  mtimeMs: z.number().int().nonnegative().nullable(),
});
export type ContextSnapshotFile = z.infer<typeof ContextSnapshotFile>;

export const ContextSnapshot = z.object({
  sessionId: Id,
  at: Timestamp,
  reason: z.enum(['turn', 'compaction']),
  cli: z.string().min(1).max(40),
  usedTokens: z.number().int().nonnegative().nullable(),
  maxTokens: z.number().int().nonnegative().nullable(),
  slices: z.array(ContextSnapshotSlice).nullable(),
  files: z.array(ContextSnapshotFile).nullable(),
  /** Ids of the chat memory record at this reading. */
  memoryIds: z.array(z.string().min(1).max(80)).nullable(),
  compactionSummary: z.string().max(20_000).nullable(),
});
export type ContextSnapshot = z.infer<typeof ContextSnapshot>;

export const ContextDiffSlice = z.object({
  key: z.string(),
  before: z.number().int().nonnegative().nullable(),
  after: z.number().int().nonnegative(),
  delta: z.number().int().nullable(),
  added: z.array(z.string()),
  removed: z.array(z.string()),
});
export type ContextDiffSlice = z.infer<typeof ContextDiffSlice>;

/** What changed between two snapshots. `diffContextSnapshots` in `context-changes.ts` builds this. */
export const ContextDiff = z.object({
  /** False on the first stored reading: there is nothing earlier to compare. */
  hasPrevious: z.boolean(),
  tokenDelta: z.number().int().nullable(),
  slices: z.array(ContextDiffSlice),
  filesEdited: z.array(z.string()),
  filesAdded: z.array(z.string()),
  filesRemoved: z.array(z.string()),
  memoryAdded: z.array(z.string()),
  memoryRemoved: z.array(z.string()),
  notReported: z.array(z.enum(['tokens', 'slices', 'files', 'memory'])),
  compacted: z.boolean(),
});
export type ContextDiff = z.infer<typeof ContextDiff>;

/** What the window reads. Null when the Labs switch does not allow this chat. */
export const ContextChangesView = z.object({
  current: ContextSnapshot.nullable(),
  previous: ContextSnapshot.nullable(),
  diff: ContextDiff.nullable(),
});
export type ContextChangesView = z.infer<typeof ContextChangesView>;
