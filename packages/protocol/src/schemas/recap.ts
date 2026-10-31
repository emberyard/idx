import { z } from 'zod';
import { RECAP, SUGGEST } from '../config.js';
import { Id, ProjectId, SessionKind } from './entities.js';

/**
 * IDX-705 O1: what a chat holds, read by the host from its stored rows (quotes only, no model). The renderer picks the asks
 * it shows (replies like "ok" left out) and adds whose turn it is and the idle time, which it already knows.
 * Absent / null = not in the chat or not reported by its CLI, never a guess.
 */
export const RecapPr = z.object({
  url: z.string().min(1).max(400),
  number: z.number().int().positive().optional(),
  /** The chat itself ran `gh pr merge` (not `--auto`) and the call did not fail. A merge done elsewhere is not known. */
  merged: z.boolean(),
  mergedAt: z.number().int().optional(),
}).strict();
export type RecapPr = z.infer<typeof RecapPr>;

export const ChatRecap = z.object({
  sessionId: Id,
  kind: SessionKind,
  /** The person's first messages (oldest first) and latest ones (newest last), text only, raw; at most `RECAP.asksScanned` each. */
  firstAsks: z.array(z.string().max(RECAP.textMaxChars)),
  lastAsks: z.array(z.string().max(RECAP.textMaxChars)),
  /** The last reply with text, verbatim (cut at `RECAP.textMaxChars`). */
  lastReply: z.string().max(RECAP.textMaxChars).nullable(),
  /** Every file the chat's turns reported changed, counted once, with the summed +/-. */
  files: z.object({ count: z.number().int().nonnegative(), add: z.number().int().nonnegative(), del: z.number().int().nonnegative(), paths: z.array(z.string()).max(RECAP.pathsMax) }).strict(),
  /** A ticket key (ABC-123) found in the title or the person's messages, newest mention first. */
  ticket: z.string().nullable(),
  pr: RecapPr.nullable(),
  /** The prompt size of the last model call the CLI reported (the context meter's figure); null = not reported. */
  contextTokens: z.number().int().nonnegative().nullable(),
  /** The conversation was compacted at least once (a /compact or auto-compact row). */
  compacted: z.boolean(),
  /** The CLI's own transcript file, when IDX knows where it is (Claude chats). */
  transcriptPath: z.string().nullable(),
  messageCount: z.number().int().nonnegative(),
}).strict();
export type ChatRecap = z.infer<typeof ChatRecap>;

/** IDX-705 O2: a recent chat that may already be about what is being typed in New chat. */
export const SuggestTier = z.enum(['ticket', 'branch', 'words']);
export type SuggestTier = z.infer<typeof SuggestTier>;
export const ChatSuggestion = z.object({
  sessionId: Id,
  projectId: ProjectId,
  tier: SuggestTier,
  /** What matched (the key, the branch, or the shared words), shown on the chip. */
  matched: z.array(z.string()).max(SUGGEST.maxWords),
  lastAt: z.number().int(),
}).strict();
export type ChatSuggestion = z.infer<typeof ChatSuggestion>;
export const SuggestParams = z.object({
  text: z.string().max(SUGGEST.maxTextChars),
  /** null = New chat with no project: every project's chats. */
  projectId: ProjectId.nullable(),
  limit: z.number().int().positive().max(SUGGEST.maxResults).optional(),
}).strict();
export type SuggestParams = z.infer<typeof SuggestParams>;

/** IDX-705 O4: chats whose own PR merge the chat ran (auto-park reads it). */
export const MergedChat = z.object({ sessionId: Id, mergedAt: z.number().int() }).strict();
export type MergedChat = z.infer<typeof MergedChat>;
