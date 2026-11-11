import { z } from 'zod';
import { ProjectCard } from './project-card.js';

/**
 * IDX-725: one found folder. `card` is the same "what is this" card a project has (IDX-706), with `projectId` = the folder's path. The CLIs that
 * touched it come from their own history stores (read-only). Worktrees of a repo are grouped under the main repo, never listed as folders.
 */
export const FoundCliTouch = z.object({
  cli: z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'antigravity']),
  /** When that CLI last worked here (ms); null = it remembers the folder but gave no time. */
  lastAt: z.number().nullable(),
});
export type FoundCliTouch = z.infer<typeof FoundCliTouch>;

export const FoundWorktree = z.object({
  path: z.string(),
  branch: z.string().nullable(),
  lastAt: z.number().nullable(),
});
export type FoundWorktree = z.infer<typeof FoundWorktree>;

export const FoundDuplicate = z.object({
  /** The other folder, or the project's folder. */
  path: z.string(),
  /** Set when the other one is already a project. */
  projectName: z.string().nullable(),
});
export type FoundDuplicate = z.infer<typeof FoundDuplicate>;

export const FoundFolder = z.object({
  path: z.string(),
  /** `repo` = has a git checkout; `folder` = a project folder with no git, or a folder only a CLI remembers. */
  kind: z.enum(['repo', 'folder']),
  /** The card; `computedAt` null = not read yet. */
  card: ProjectCard,
  clis: z.array(FoundCliTouch),
  /** Newest of: the card's activity and every CLI's last time here (and its worktrees'). */
  lastActivityAt: z.number().nullable(),
  lastActivitySource: z.enum(['chat', 'commit', 'file', 'cli']).nullable(),
  state: z.enum(['active', 'quiet', 'dormant']),
  worktrees: z.array(FoundWorktree),
  /** Same git remote as another found folder or an existing project. */
  duplicates: z.array(FoundDuplicate),
});
export type FoundFolder = z.infer<typeof FoundFolder>;

export const FoundScanStatus = z.object({
  running: z.boolean(),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable(),
  dirsListed: z.number().int().nonnegative(),
  /** Folders whose card is still being read. */
  reading: z.number().int().nonnegative(),
  /** The pass stopped at a cap (directories or folders): the list may be incomplete. */
  partial: z.boolean(),
  /** Directories left alone because they hold too many entries. */
  skippedHuge: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type FoundScanStatus = z.infer<typeof FoundScanStatus>;

export const FoundListResult = z.object({
  /** The switch: Off lists nothing and does no work. */
  enabled: z.boolean(),
  /** Limited: only this many (the most recent). null = no cap. */
  cap: z.number().int().nullable(),
  folders: z.array(FoundFolder),
  ignored: z.number().int().nonnegative(),
  scan: FoundScanStatus,
});
export type FoundListResult = z.infer<typeof FoundListResult>;

export const FoundConfigSchema = z.object({
  roots: z.array(z.string()),
  excludes: z.array(z.string()),
  depth: z.number().int(),
  /** True while the stored values are the defaults. */
  isDefault: z.boolean(),
});
export type FoundConfigSchema = z.infer<typeof FoundConfigSchema>;
