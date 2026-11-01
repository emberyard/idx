import { z } from 'zod';

/** IDX-736 Shared instructions: wire types (see SHARED_INSTRUCTIONS). */
export const SharedCliId = z.enum(['gemini', 'antigravity', 'grok', 'cursor']);
export const SharedScopeId = z.enum(['user', 'project']);
export const SharedScopeParams = z.object({ scope: SharedScopeId, projectId: z.string().min(1).max(64).optional() });
export type SharedScopeParams = z.infer<typeof SharedScopeParams>;

export const SharedCliRow = z.object({
  cli: SharedCliId,
  name: z.string(),
  how: z.enum(['block', 'rule-file', 'native', 'shares', 'unavailable']),
  confidence: z.enum(['docs', 'third-party', 'unconfirmed']),
  /** Where the CLI loads it from, in plain words. */
  note: z.string(),
  status: z.enum(['in-sync', 'out-of-date', 'not-set-up', 'not-available']),
  /** Why, when the status is not available or not set up for a reason. */
  reason: z.string().optional(),
  /** The file IDX would write (absolute), or null when it writes nothing. */
  file: z.string().nullable(),
  /** The press of Apply is possible (a file to write, a source, and nothing blocking). */
  canApply: z.boolean(),
  /** The newest change of this row that can still be undone (Settings > Files IDX changed), or null. */
  undoId: z.string().nullable(),
});
export type SharedCliRow = z.infer<typeof SharedCliRow>;

export const SharedScopeView = z.object({
  scope: SharedScopeId,
  projectId: z.string().nullable(),
  /** The person's own instructions file that every CLI is pointed at (absolute), or null when there is none. */
  source: z.object({ path: z.string(), rel: z.string(), tokens: z.number() }).nullable(),
  /** Why the source cannot be used, or null. */
  problem: z.string().nullable(),
  /** Kinds of secret the source looks like it holds (never the text). */
  secrets: z.array(z.string()),
  rows: z.array(SharedCliRow),
});
export type SharedScopeView = z.infer<typeof SharedScopeView>;

export const SharedPreview = z.object({
  cli: SharedCliId,
  name: z.string(),
  scope: SharedScopeId,
  projectId: z.string().nullable(),
  file: z.string(),
  action: z.enum(['create', 'append', 'update', 'unchanged', 'blocked']),
  reason: z.string().optional(),
  removed: z.array(z.string()),
  added: z.array(z.string()),
  tokens: z.number(),
  blocked: z.boolean(),
});
export type SharedPreview = z.infer<typeof SharedPreview>;
