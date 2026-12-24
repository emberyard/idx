import { z } from 'zod';
import { FileDiff, Id } from './entities.js';
import { PrCheck, PrInfo } from './jira-links.js';

/**
 * IDX-1166 (wave 5): review and ship from the chat. Shapes of `session.changes`, `review.*`, `git.*` and `pr.*` (spec section 8.2).
 * Every field a client may leave out is optional, so an older host or phone parses as before. The words are in `config-review.ts`.
 */

/** One finding of the secret check before a commit. `line` is null for a file named like a secret; `match` is masked. */
export const SecretFinding = z.object({
  path: z.string().min(1),
  line: z.number().int().positive().nullable(),
  /** What it is, in words ("GitHub token", "secrets file (.env)"). */
  kind: z.string().min(1),
  match: z.string(),
});
export type SecretFinding = z.infer<typeof SecretFinding>;

export const ChangesScope = z.enum(['turn', 'commit', 'chat']);
export type ChangesScope = z.infer<typeof ChangesScope>;

export const ChangesBase = z.object({
  /** "Before turn 3", "HEAD a1b2c3d", "Start of this chat". */
  label: z.string(),
  at: z.number().int().nonnegative().nullable(),
  sha: z.string().nullable(),
});
export type ChangesBase = z.infer<typeof ChangesBase>;

export const SessionChangesParams = z.object({
  sessionId: Id,
  scope: ChangesScope,
  /** `scope: 'turn'`: the turn (absent = the latest). */
  messageId: Id.optional(),
  ignoreWhitespace: z.boolean().optional(),
});
export type SessionChangesParams = z.infer<typeof SessionChangesParams>;

export const SessionChangesResult = z.object({
  /** Where the host read it: the per-turn copies, the shadow store, or git in the chat's folder. */
  source: z.enum(['turn', 'shadow', 'git']),
  files: z.array(FileDiff),
  base: ChangesBase,
  /** Paths this chat changed (the union of its turns' files), so "Not from this chat" can be shown. */
  chatFiles: z.array(z.string()),
  truncated: z.boolean(),
  /** Why the scope cannot be shown ("Not a git repository", "Turn snapshots are off for this project"). */
  unavailable: z.string().optional(),
  /** ticket 1934: the chat's folder, which `files` are relative to (a chat in its own copy is not in the project folder). */
  folder: z.string().optional(),
});
export type SessionChangesResult = z.infer<typeof SessionChangesResult>;

// ---- review marks, comments and the pending note --------------------------------------------------------------------------------

export const ReviewComment = z.object({
  id: Id,
  /** Relative to the chat's folder. */
  path: z.string().min(1),
  side: z.enum(['old', 'new']),
  line: z.number().int().positive(),
  /** Same as `line` for one line. */
  endLine: z.number().int().positive(),
  /** The exact text of the commented lines. */
  lineText: z.array(z.string()),
  text: z.string(),
  state: z.enum(['draft', 'sent', 'resolved', 'outdated']),
  /** The user message that carried it, once sent. */
  messageId: Id.optional(),
  at: z.number().int().nonnegative(),
});
export type ReviewComment = z.infer<typeof ReviewComment>;

export const ReviewMark = z.object({ path: z.string().min(1), hunkHash: z.string().min(1).optional() });
export type ReviewMark = z.infer<typeof ReviewMark>;

export const ReviewGetResult = z.object({
  accepted: z.array(ReviewMark),
  comments: z.array(ReviewComment),
  /** The note that will be put in front of the owner's next message (null = none). */
  note: z.string().nullable(),
  /** How many times the failure was sent to the agent for this chat's PR. */
  fixSends: z.number().int().nonnegative(),
  /** While true, the agent's own push and PR writes are held (also in Bypass). */
  shipHold: z.boolean(),
});
export type ReviewGetResult = z.infer<typeof ReviewGetResult>;

const NewComment = z.object({
  /** The host makes one when absent. */
  id: Id.optional(),
  path: z.string().min(1),
  side: z.enum(['old', 'new']),
  line: z.number().int().positive(),
  endLine: z.number().int().positive(),
  lineText: z.array(z.string()),
  text: z.string().min(1),
});
/** `add` carries the whole comment; the others name it by `id` (`edit` also the new text). */
export const ReviewCommentParams = z.discriminatedUnion('op', [
  z.object({ sessionId: Id, op: z.literal('add'), comment: NewComment }),
  z.object({ sessionId: Id, op: z.literal('edit'), comment: z.object({ id: Id, text: z.string().min(1) }) }),
  z.object({ sessionId: Id, op: z.enum(['delete', 'resolve', 'reopen']), comment: z.object({ id: Id }) }),
]);
export type ReviewCommentParams = z.infer<typeof ReviewCommentParams>;

// ---- git ---------------------------------------------------------------------------------------------------------------------------

export const FileStatus = z.enum(['added', 'modified', 'deleted', 'renamed']);
export type FileStatus = z.infer<typeof FileStatus>;

export const GitStatus = z.object({
  /** False: the chat's folder is not a git repository; every other field is then empty. */
  repo: z.boolean(),
  branch: z.string(),
  /** The folder is the chat's own copy (branch `idx/<12 chars>`). */
  copy: z.boolean(),
  protected: z.boolean(),
  defaultBranch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  /** Files changed in the folder (tracked and untracked). */
  dirty: z.number().int().nonnegative(),
  /** ticket 1940: which files those are, relative to `folder` (capped; a file left out is simply not claimed). Absent from an older host. */
  dirtyFiles: z.array(z.string()).optional(),
  folder: z.string().optional(),
  lastCommit: z.object({ sha: z.string(), subject: z.string(), pushed: z.boolean() }).nullable(),
});
export type GitStatus = z.infer<typeof GitStatus>;

export const CommitPlanFile = z.object({
  path: z.string().min(1),
  status: FileStatus,
  add: z.number().int().nonnegative(),
  del: z.number().int().nonnegative(),
  /** This chat changed it (ticked by default). */
  fromChat: z.boolean(),
  untracked: z.boolean(),
  /** Changes in it the owner has not accepted ("Not reviewed (2 changes)"); 0 = all reviewed. */
  unreviewed: z.number().int().nonnegative(),
  /** Pieces of this file the owner accepted in the Changes view: 1 for a whole-file mark, else the number of accepted changes. Accept stages; the commit sheet starts from what was accepted. Absent from an older host. */
  accepted: z.number().int().nonnegative().optional(),
});
export type CommitPlanFile = z.infer<typeof CommitPlanFile>;

export const CommitPlan = z.object({
  files: z.array(CommitPlanFile),
  secrets: z.array(SecretFinding),
  draft: z.object({ subject: z.string(), body: z.string() }),
  branch: z.object({ name: z.string(), protected: z.boolean(), suggested: z.string() }),
  /** The title of another chat that is working in this folder (a branch switch is refused), else null. */
  otherWriter: z.string().nullable(),
  /** The folder's git has a user name and email. */
  identity: z.boolean(),
  /** IDX-1166 lane C: the plan's token. `git.commit` accepts only a plan the host issued that still matches the folder and branch. Absent = an older host. */
  token: z.string().optional(),
});
export type CommitPlan = z.infer<typeof CommitPlan>;

export const GitCommitParams = z.object({
  sessionId: Id,
  /** Only these files are committed. */
  paths: z.array(z.string().min(1)).min(1).max(5000),
  subject: z.string().min(1).max(500),
  body: z.string().max(100_000),
  /** Commit to a new branch of this name (`git switch -c`). */
  newBranch: z.string().min(1).max(200).optional(),
  /** The owner confirmed committing on a protected branch. */
  confirmProtected: z.boolean().optional(),
  /** The owner reviewed the secret findings (High hold). */
  secretsReviewed: z.boolean().optional(),
  /** IDX-1166 lane C: the token of the plan the owner saw (`CommitPlan.token`). Absent = the host's latest plan for this chat. */
  planToken: z.string().optional(),
});
export type GitCommitParams = z.infer<typeof GitCommitParams>;

// ---- pull request ------------------------------------------------------------------------------------------------------------------

export const PrPlan = z.object({
  /** `owner/name`. */
  repo: z.string(),
  visibility: z.enum(['public', 'private', 'internal']),
  /** The remote's address, shown in full. */
  url: z.string(),
  base: z.string(),
  bases: z.array(z.string()),
  head: z.string(),
  /** The branch is already pushed and up to date: only `gh pr create` runs. */
  pushed: z.boolean(),
  commits: z.array(z.object({ sha: z.string(), subject: z.string() })),
  title: z.string(),
  body: z.string(),
  /** The ticket key found for the title, else null ("No ticket key"). */
  key: z.string().nullable(),
  draft: z.boolean(),
  /** IDX-1166 lane C: the plan's token (`PrCreateParams.planToken`). Absent = an older host. */
  token: z.string().optional(),
  /** ticket 1934: an open pull request of this chat already takes this branch: only the push runs. */
  openPr: z.number().int().positive().optional(),
});
export type PrPlan = z.infer<typeof PrPlan>;

export const PrCreateParams = z.object({
  sessionId: Id,
  base: z.string().min(1).max(200),
  title: z.string().min(1).max(500),
  body: z.string().max(100_000),
  draft: z.boolean(),
  /** The owner ticked "Open without a key". */
  allowNoKey: z.boolean().optional(),
  /** IDX-1166 lane C: the token of the plan the owner saw (`PrPlan.token`). Absent = the host's latest plan for this chat. */
  planToken: z.string().optional(),
  /** IDX-1166 lane C: the repository is public and the owner passed the High hold (Review, then hold). Refused without it. */
  confirmPublic: z.boolean().optional(),
});
export type PrCreateParams = z.infer<typeof PrCreateParams>;

export const PrChecksResult = z.object({ pr: PrInfo, checks: z.array(PrCheck), /** IDX-1166 lane C: why polling stopped ("Checks unavailable: <reason>"). */ unavailable: z.string().optional() });
export type PrChecksResult = z.infer<typeof PrChecksResult>;

/** The `pr` event: pushed by the host when a PR or its checks change; windows and phones never poll. */
export const PrEvent = z.object({ type: z.literal('pr'), sessionId: Id, pr: PrInfo.nullable(), checks: z.array(PrCheck), /** IDX-1166 lane C: why polling stopped. */ unavailable: z.string().optional() });
export type PrEvent = z.infer<typeof PrEvent>;
