import { z } from 'zod';

/**
 * IDX-706: the "what is this" card of one project. Built by the host from rules only (README, manifests, git, IDX's own chats,
 * a cheap file sample). A `null` fact means "not found / not applicable", and a `false` unsaved flag only ever means "nothing found":
 * a git call that failed or timed out leaves `dirty` / `unpushed` null, never 0.
 */
export const ProjectCard = z.object({
  projectId: z.string().min(1),
  /** README heading + first sentence, else a manifest description; null = none found. */
  description: z.string().nullable(),
  /** The file the description came from (README.md, package.json, ...); shown on hover so the line is never "invented". */
  descriptionSource: z.string().nullable(),
  stack: z.array(z.string()),
  monorepo: z.boolean(),
  git: z.boolean(),
  /** `owner/repo` for a known host, else the URL with credentials removed; null = no remote (or not git). */
  remote: z.string().nullable(),
  branch: z.string().nullable(),
  /** Changed or untracked files; null = not git, or git did not answer. */
  dirty: z.number().int().nonnegative().nullable(),
  /** Commits not on the upstream branch; null = no upstream (or not git, or no answer). */
  unpushed: z.number().int().nonnegative().nullable(),
  /** IDX chats in this project (not archived, shells left out). */
  chats: z.number().int().nonnegative(),
  /** Newest of: an IDX chat, the last commit, a sampled file change (ms); null = nothing found. */
  lastActivityAt: z.number().nullable(),
  /** Where that newest time came from. */
  lastActivitySource: z.enum(['chat', 'commit', 'file']).nullable(),
  state: z.enum(['active', 'quiet', 'dormant']),
  /** Work that exists only in this folder: uncommitted changes, unpushed commits, or a git repo with no remote. */
  unsaved: z.boolean(),
  unsavedReasons: z.array(z.enum(['dirty', 'unpushed', 'noRemote'])),
  /** Dormant, nothing unsaved. A suggestion only: archiving hides the project in IDX and never touches the folder. */
  suggestArchive: z.boolean(),
  folderMissing: z.boolean(),
  /** The folder was too big to read fully: the activity time comes from a sample. */
  sampled: z.boolean(),
  /** When the file/git facts were read (ms); null = not read yet. */
  computedAt: z.number().nullable(),
});
export type ProjectCard = z.infer<typeof ProjectCard>;

export const ProjectCardsResult = z.object({
  cards: z.array(ProjectCard),
  /** Projects still being read in the background; the page asks again shortly. */
  refreshing: z.number().int().nonnegative(),
});
export type ProjectCardsResult = z.infer<typeof ProjectCardsResult>;
