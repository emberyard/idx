import { z } from 'zod';
import { PHONE_REMOTE, RECAP, SUGGEST } from '../config.js';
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
  /** ticket 1936: the agent's latest compaction summary, when one is stored. */
  compactSummary: z.string().max(RECAP.handoffSummaryChars).optional(),
  /** ticket 1936: decisions, goals and open items of the chat's memory record, the pinned and edited ones first. */
  notes: z.array(z.string().max(RECAP.handoffNoteChars)).max(RECAP.handoffNotesMax).optional(),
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

/**
 * IDX-674 P0: a chat's latest finished answer as the phone shows it: a spoken-length summary of the reply (rules only, see
 * `spoken.ts`), the files its turn changed, and the turn summary message whose `session.diff` holds the changes. Read from stored rows.
 */
const DETAIL_ITEM = z.string().min(1).max(PHONE_REMOTE.results.detail.itemChars);
const DETAIL_LIST = z.array(DETAIL_ITEM).max(PHONE_REMOTE.results.detail.maxItems);
export const ChatResultDetail = z.object({
  happened: DETAIL_LIST,
  why: DETAIL_LIST,
  notDone: DETAIL_LIST,
  question: DETAIL_ITEM.nullable(),
  checks: z.array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(40), ok: z.boolean() }).strict()).max(PHONE_REMOTE.results.detail.checks.length),
  /** ticket 1918, additive: checks that ran and prove nothing (not finished, result not known, edited after). Absent from an older Mac. */
  unproven: z.array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(40), state: z.enum(['unfinished', 'unknown', 'stale']), ok: z.boolean() }).strict()).max(PHONE_REMOTE.results.detail.checks.length).optional(),
}).strict();
export type ChatResultDetail = z.infer<typeof ChatResultDetail>;
export const ChatResultParams = z.object({
  id: Id,
  detail: z.boolean().optional(),
  /** ticket 2049, additive: answer once the turn's files are known, also those the agent did not report. */
  settled: z.boolean().optional(),
});
export type ChatResultParams = z.infer<typeof ChatResultParams>;
export const ChatResult = z.object({
  sessionId: Id,
  projectId: ProjectId,
  /** The reply the summary was taken from; null = the turn ended without a written answer. */
  replyId: Id.nullable(),
  /** The turn summary row (`worked` / `usage` / `files_changed`): the `messageId` for `session.diff`. null = no summary row. */
  summaryId: Id.nullable(),
  spokenSummary: z.string().max(PHONE_REMOTE.results.spoken.maxChars).nullable(),
  /** When the answer finished (the summary row, else the reply). */
  finishedAt: z.number().int(),
  /** `failed` = the chat stopped with an error after it. */
  outcome: z.enum(['done', 'failed']),
  files: z.object({
    count: z.number().int().nonnegative(),
    add: z.number().int().nonnegative(),
    del: z.number().int().nonnegative(),
    list: z.array(z.object({ path: z.string().min(1), add: z.number().int().nonnegative(), del: z.number().int().nonnegative() }).strict()).max(PHONE_REMOTE.results.filesMax),
    /** The host kept before/after snapshots for the turn: `session.diff` can show it. */
    diff: z.boolean(),
    /** ticket 2049, additive: only when the caller asks (`settled`): no file is listed, and nothing shows that none changed. */
    unsure: z.literal(true).optional(),
  }).strict(),
  workedMs: z.number().int().nonnegative().nullable(),
  steps: z.number().int().nonnegative().nullable(),
  /**
   * IDX-746 P7, additive: only when the caller asks (`session.result` with `detail: true`), so an older phone, which never asks, never
   * sees a field its strict schema does not know. The reply's own sentences sorted into what happened / why / what was not done, the
   * checks the turn ran (last run of each kind) and the question the reply ended on.
   */
  detail: ChatResultDetail.optional(),
}).strict();
export type ChatResult = z.infer<typeof ChatResult>;
export const ChatResultsParams = z.object({
  /** Answers that finished at or after this time (ms); absent = `PHONE_REMOTE.results.catchupDefaultMs` ago. */
  since: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(PHONE_REMOTE.results.catchupMax).optional(),
}).strict();
export type ChatResultsParams = z.infer<typeof ChatResultsParams>;
