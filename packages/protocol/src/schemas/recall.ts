import { z } from 'zod';
import { RECALL, RECALL_CLIS } from '../config-recall.js';

/** IDX-920: the CLIs whose saved chats the past-chats index reads (Codex too: it has no driver here, but its chats are yours). */
export const RecallCli = z.enum(RECALL_CLIS);

/** One past chat found by `recall.search`: one row per chat (repeats of the same chat folded under it). */
export const RecallHit = z.object({
  /** The index's id of the chat (stable while the file stays where it is). */
  id: z.string(),
  cli: RecallCli,
  /** The CLI's own id of the conversation (what its resume flag takes). */
  nativeId: z.string(),
  title: z.string(),
  /** The folder the chat ran in; '' when the store does not say. */
  folder: z.string(),
  startedAt: z.number(),
  updatedAt: z.number(),
  /** Sub-agent transcript or a headless run, not a chat you typed in. Ranked lower. */
  agent: z.boolean(),
  /** The best matching message: its place in the chat (0-based), role, snippet and the matches inside the snippet. */
  seq: z.number().int().nonnegative(),
  role: z.enum(['user', 'assistant']),
  snippet: z.string(),
  matches: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().positive()])),
  hits: z.number().int().nonnegative(),
  /** When the matching message was said (0 = the store keeps no time). */
  ts: z.number(),
  /** The IDX chat that holds this conversation: ⌘K opens it at the matching message instead of the reader. */
  held: z.object({ sessionId: z.string(), projectId: z.string(), messageId: z.string().optional() }).optional(),
  /** Other chats that look like repeats of this one (same tool, folder and first message), newest first. */
  repeats: z.array(z.object({ id: z.string(), updatedAt: z.number() })),
  /** IDX-1405: the app's Claude account whose own folder holds this chat (absent = the default ~/.claude). */
  account: z.string().optional(),
});
export type RecallHit = z.infer<typeof RecallHit>;

export const RecallSearchParams = z.object({
  query: z.string().min(1).max(RECALL.tools.queryMaxChars),
  limit: z.number().int().min(1).max(RECALL.search.maxLimit).optional(),
  cli: RecallCli.optional(),
  /** Part of the folder path (case-insensitive). */
  folder: z.string().max(512).optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  /** Leave agent work out. */
  ownOnly: z.boolean().optional(),
});
export type RecallSearchParams = z.infer<typeof RecallSearchParams>;

/**
 * IDX-1165: the Past chats list on the Projects page: the index's chats newest first, with no query. Paged by `before` (an `updatedAt`; with `beforeId`
 * the last row's id, so chats with the same time are neither repeated nor skipped). Sub-agent and headless runs are left out with `ownOnly`.
 */
export const RecallRecentParams = z.object({
  limit: z.number().int().min(1).max(RECALL.recent.maxLimit).optional(),
  before: z.number().optional(),
  beforeId: z.string().max(RECALL.tools.idMaxChars).optional(),
  cli: RecallCli.optional(),
  /** Part of the folder path (case-insensitive). */
  folder: z.string().max(RECALL.text.folderMaxChars).optional(),
  /** IDX-1405: `folder` is the whole path (the By folder view's "Show all"), not a part of it. */
  exact: z.boolean().optional(),
  ownOnly: z.boolean().optional(),
});
export type RecallRecentParams = z.infer<typeof RecallRecentParams>;

/** IDX-1405: Past chats by folder, the folders with the newest chat first (paged by `offset`). */
export const RecallFoldersParams = z.object({
  limit: z.number().int().min(1).max(RECALL.folders.maxLimit).optional(),
  offset: z.number().int().min(0).optional(),
  cli: RecallCli.optional(),
  ownOnly: z.boolean().optional(),
});
export type RecallFoldersParams = z.infer<typeof RecallFoldersParams>;

/** IDX-1405: one folder the CLIs saved chats in ('' = the store keeps no folder), its count and its newest chats. */
export const RecallFolder = z.object({
  folder: z.string(),
  count: z.number().int().nonnegative(),
  updatedAt: z.number(),
  clis: z.array(RecallCli),
  chats: z.array(RecallHit),
  /** IDX-1555: the folder is not on disk any more (checked once per page, only for the folders on it); absent = not checked or there. */
  missing: z.boolean().optional(),
});
export type RecallFolder = z.infer<typeof RecallFolder>;

/**
 * IDX-1555: how many chats each folder holds, from the index only (no store is read). `known: false` = the index is off or still building, so
 * no figure is shown (never 0). Agent runs are left out, like the list's "Hide agent runs".
 */
export const RecallCounts = z.object({
  known: z.boolean(),
  folders: z.array(z.object({ folder: z.string(), chats: z.number().int().positive(), lastActivityAt: z.number() })),
});
export type RecallCounts = z.infer<typeof RecallCounts>;

export const RecallStatus = z.object({
  enabled: z.boolean(),
  state: z.enum(['off', 'building', 'ready']),
  chats: z.number().int().nonnegative(),
  messages: z.number().int().nonnegative(),
  bytes: z.number().nonnegative(),
  lastPassAt: z.number().nullable(),
  /** Stores that could not be read on the last pass (the rest still work). */
  unreadable: z.array(z.object({ cli: RecallCli, reason: z.string() })),
});
export type RecallStatus = z.infer<typeof RecallStatus>;

export const RecallMessage = z.object({ seq: z.number().int().nonnegative(), role: z.enum(['user', 'assistant']), text: z.string(), ts: z.number() });
export type RecallMessage = z.infer<typeof RecallMessage>;

export const RecallReadParams = z.object({
  id: z.string().min(1).max(RECALL.tools.idMaxChars),
  /** The message to centre on (a hit's `seq`); absent = the start of the chat. */
  seq: z.number().int().nonnegative().optional(),
  /** Messages before / after `seq` (capped). */
  before: z.number().int().min(0).max(RECALL.read.maxMessages).optional(),
  after: z.number().int().min(0).max(RECALL.read.maxMessages).optional(),
});
export type RecallReadParams = z.infer<typeof RecallReadParams>;

export const RecallRead = z.object({
  id: z.string(),
  cli: RecallCli,
  nativeId: z.string(),
  title: z.string(),
  folder: z.string(),
  startedAt: z.number(),
  updatedAt: z.number(),
  agent: z.boolean(),
  /** Messages in the chat (what the index holds). */
  total: z.number().int().nonnegative(),
  messages: z.array(RecallMessage),
  /** Text was cut to stay under the read cap. */
  cut: z.boolean(),
  /** The IDX chat that holds this conversation, if one does (open that instead of the reader). */
  heldBy: z.object({ sessionId: z.string(), projectId: z.string() }).optional(),
  /** IDX-1405: the app's Claude account whose own folder holds this chat (absent = the default ~/.claude). */
  account: z.string().optional(),
  /** The IDX project whose folder this chat ran in, if one (it can be opened as a chat there). */
  projectId: z.string().optional(),
});
export type RecallRead = z.infer<typeof RecallRead>;
