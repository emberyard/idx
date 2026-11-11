import { z } from 'zod';
import { Id, ProjectId, Timestamp } from './entities.js';

/** IDX-716: the CLIs whose own chat stores the host can list (the five IDX runs; Codex has no IDX driver). */
export const OutsideCli = z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'antigravity']);
export type OutsideCli = z.infer<typeof OutsideCli>;

/** IDX-716: one chat a CLI saved for a project's folder, started outside IDX (not held by any IDX chat). */
export const OutsideChat = z.object({
  cli: OutsideCli,
  /** The CLI's own id (what its resume flag takes). */
  nativeId: Id,
  projectId: ProjectId,
  title: z.string(),
  /** The first thing typed, one line (absent when the store does not keep it readable). */
  firstPrompt: z.string().optional(),
  lastModified: Timestamp,
  /** User + agent messages with text; null = not read (too large, or the store has no readable text). */
  count: z.number().int().nonnegative().nullable(),
  /** What `count` counts: Antigravity reports steps, not messages. */
  countUnit: z.enum(['messages', 'steps']),
  /** False when the messages themselves cannot be read (Antigravity's binary store): preview shows title and the CLI's preview only. */
  readable: z.boolean(),
  hidden: z.boolean(),
});
export type OutsideChat = z.infer<typeof OutsideChat>;

export const OutsideList = z.object({
  projectId: ProjectId,
  /** False when the Labs switch does not allow this project: only Claude Code chats are listed (as before IDX-716). */
  allowed: z.boolean(),
  chats: z.array(OutsideChat),
  hiddenCount: z.number().int().nonnegative(),
  /** A CLI whose store could not be read for this folder, with the reason in words. */
  unreadable: z.array(z.object({ cli: OutsideCli, reason: z.string() })),
  scannedAt: Timestamp,
});
export type OutsideList = z.infer<typeof OutsideList>;

export const OutsideRef = z.object({ projectId: ProjectId, cli: OutsideCli, nativeId: Id }).strict();
export type OutsideRef = z.infer<typeof OutsideRef>;

export const OutsidePreview = z.object({
  cli: OutsideCli,
  nativeId: Id,
  readable: z.boolean(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() })),
  /** Messages left out (only the newest OUTSIDE_CHATS.previewMessages are sent). */
  omitted: z.number().int().nonnegative(),
  /** The CLI's own preview line when the messages cannot be read. */
  note: z.string().optional(),
});
export type OutsidePreview = z.infer<typeof OutsidePreview>;
