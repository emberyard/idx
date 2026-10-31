import { z } from 'zod';

/** IDX-520: one place where the layers have drifted apart (see SYNC_CHECK). Read-only; `open` says what one click opens. */
export const SyncRule = z.enum(['commit-no-key', 'chat-no-pr', 'merged-not-done', 'docs-missing']);
export type SyncRule = z.infer<typeof SyncRule>;

export const SyncOpen = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('chat'), projectId: z.string().min(1), sessionId: z.string().min(1), label: z.string() }),
  z.object({ kind: z.literal('url'), url: z.string().url(), label: z.string() }),
]);
export type SyncOpen = z.infer<typeof SyncOpen>;

export const SyncFinding = z.object({
  /** Stable for the same drift (rule + the thing it is about), so the list does not flicker between runs. */
  id: z.string().min(1),
  rule: SyncRule,
  projectId: z.string().min(1),
  projectName: z.string(),
  title: z.string(),
  detail: z.string(),
  ticketKey: z.string().nullable(),
  /** When the thing happened (commit time or chat activity, ms); null = unknown. */
  at: z.number().nullable(),
  open: SyncOpen.nullable(),
});
export type SyncFinding = z.infer<typeof SyncFinding>;

export const SyncNote = z.object({ code: z.enum(['jira-off', 'jira-failed', 'skipped', 'partial']), text: z.string() });
export type SyncNote = z.infer<typeof SyncNote>;

export const SyncCheckResult = z.object({
  /** False when the Labs switch is Off (nothing was read). */
  enabled: z.boolean(),
  ranAt: z.number().nullable(),
  findings: z.array(SyncFinding),
  /** Findings dropped by the per-rule cap. */
  more: z.number().int().nonnegative(),
  notes: z.array(SyncNote),
  counts: z.object({ projects: z.number().int().nonnegative(), commits: z.number().int().nonnegative(), chats: z.number().int().nonnegative() }),
});
export type SyncCheckResult = z.infer<typeof SyncCheckResult>;
