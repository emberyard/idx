/**
 * IDX-1166 (wave 5, lane A): review and ship from the chat. The words, numbers and rules of the turn-end card, the Changes view, line
 * comments, the Commit and Ship sheets and checks coming back into the chat. One file, so desktop and both phone apps show the same text
 * and every lane reads the same numbers. Its own file, not config.ts, so other work on config does not collide with it.
 * Browser-safe: no node built-ins.
 *
 * Nothing here changes an existing default: permission modes, Bypass's held list and trust levels stay where they are (`config.ts`,
 * `config-bypass.ts`); this file only reads them.
 *
 * The risk words are the approval card's own (`APPROVAL_FLOW.copy.risk`: "Low risk", "Medium risk", "High risk").
 */

import type { CheckState } from './check-runs.js';
import { BYPASS_HELD } from './config-bypass.js';
import { APPROVAL_FLOW, SERIOUS_APPROVAL } from './config-approval-card.js';
import { APPROVALS, DIFFS, SNAPSHOTS, WORDS } from './config.js';

// ---------------------------------------------------------------------------------------------------------------------------------
// Risk of every action in the wave (spec section 7). Data, in one place; the matching test copies the spec table.
// ---------------------------------------------------------------------------------------------------------------------------------

/** `none` = changes nothing outside IDX (Accept). Low = one press and an Undo; Medium = press, see the whole command, press again; High = Review, then hold. */
export type ShipRisk = 'none' | 'low' | 'medium' | 'high';

export type ShipActionId =
  | 'accept' | 'revert-hunk' | 'revert-file' | 'revert-untracked' | 'undo-turn' | 'create-branch' | 'commit' | 'push' | 'open-pr'
  | 'rerun-checks' | 'send-failure' | 'send-comments' | 'agent-push-held';

/**
 * `never` = no ask (one press does it); `always` = asks every time; `on-escalation` = the sheet is the review and an extra ask appears
 * only when the risk is above Low (Commit); `from-third` = asks from the third send on (Send failure to agent).
 */
export type ShipAsks = 'never' | 'always' | 'on-escalation' | 'from-third';

export interface ShipActionRow {
  /** The action as the spec's table names it. */
  action: string;
  /** The level when nothing makes it worse. */
  risk: ShipRisk;
  /** The spec's words for the level, including what raises it. */
  riskText: string;
  asks: ShipAsks;
  /** The spec's words for "Asks". */
  asksText: string;
  confirmationShows: string;
  undo: string;
  mustNever: string;
}

export type ShipEscalation = 'protected-branch' | 'secret-finding' | 'public-repo' | 'third-send';
/** What raises a level: the first matching escalation of the action wins when it is higher than the base. */
export type ShipContext = Partial<Record<ShipEscalation, boolean>> & { sendNumber?: number };

const ROWS: Readonly<Record<ShipActionId, ShipActionRow>> = {
  accept: {
    action: 'Accept / unaccept', risk: 'none', riskText: 'none', asks: 'never', asksText: 'no', confirmationShows: 'n/a', undo: 'toggle',
    mustNever: 'touch git or files',
  },
  'revert-hunk': {
    action: 'Undo hunk', risk: 'low', riskText: 'Low', asks: 'never', asksText: 'no (press = done)', confirmationShows: 'toast with the file and change number',
    undo: '"Undo the undo" (host restores the bytes it replaced, only while the file still equals what the revert wrote)',
    mustNever: 'write when the region changed since; revert while Whitespace is hidden',
  },
  'revert-file': {
    action: 'Undo file', risk: 'low', riskText: 'Low', asks: 'never', asksText: 'no', confirmationShows: 'toast', undo: 'same',
    mustNever: 'delete a file the reply did not create; touch files outside the chat\'s folder (`relativeIn`)',
  },
  'revert-untracked': {
    action: 'Undo untracked file (Since last commit)', risk: 'medium', riskText: 'Medium', asks: 'always', asksText: 'yes',
    confirmationShows: 'path + "This file is not in git; it will be deleted"',
    undo: 'snapshot before (`snapshotBefore \'before-revert\'`) + Undo the undo', mustNever: 'delete without the pre-revert snapshot succeeding',
  },
  'undo-turn': {
    action: 'Undo this turn', risk: 'medium', riskText: 'Medium', asks: 'always', asksText: 'yes', confirmationShows: 'per-file plan (existing `SnapshotRestore` preview)',
    undo: '"Undo the undo" (existing)', mustNever: 'run while the chat works (`SNAPSHOTS.copy.working`)',
  },
  'create-branch': {
    action: 'Create branch', risk: 'low', riskText: 'Low', asks: 'never', asksText: 'no (part of the commit sheet)', confirmationShows: 'branch name in the sheet',
    undo: '`git branch -m` back before push; the branch itself stays', mustNever: 'switch branches in a folder where another chat is working',
  },
  commit: {
    action: 'Commit', risk: 'low', riskText: 'Low (Medium on a protected branch)', asks: 'on-escalation', asksText: 'sheet is the review; Medium confirms again',
    confirmationShows: 'files, message, branch',
    undo: '"Undo commit" (`git reset --soft HEAD~1`, only while HEAD is that sha and it is not pushed)',
    mustNever: 'commit unticked files; use `-a`, `--amend`, `--no-verify`; commit a secret finding without the High hold',
  },
  push: {
    action: 'Push', risk: 'medium', riskText: 'Medium (inside Push and open PR)', asks: 'always', asksText: 'yes',
    confirmationShows: 'remote URL, repo + visibility, exact command, commit list',
    undo: 'none from IDX (say so: "Pushes cannot be undone from IDX")',
    mustNever: '`--force`, `--force-with-lease`, `+refspec`, `--delete`, `--mirror`, `--tags`; push to a protected branch',
  },
  'open-pr': {
    action: 'Open PR', risk: 'medium', riskText: 'Medium; High if the repo is public', asks: 'always', asksText: 'yes',
    confirmationShows: 'title, body, base, head, draft, repo, exact command',
    undo: '"Close PR" link in the toast opens the PR in the browser (IDX does not close it)',
    mustNever: 'sign in; use `--dry-run` (it may push); open without the owner\'s press',
  },
  'rerun-checks': {
    action: 'Re-run failed checks', risk: 'medium', riskText: 'Medium (spends CI minutes)', asks: 'always', asksText: 'yes',
    confirmationShows: '`gh run rerun <id> --failed` + "uses GitHub Actions minutes"', undo: 'none', mustNever: 're-run on a timer',
  },
  'send-failure': {
    action: 'Send failure to agent', risk: 'low', riskText: 'Low (Medium from the 3rd)', asks: 'from-third', asksText: '3rd+', confirmationShows: 'the report text (fold)',
    undo: 'the message can be withdrawn while queued (existing)',
    mustNever: 'send without a press; let the agent push during the fix reply without the owner\'s Allow',
  },
  'send-comments': {
    action: 'Send review comments', risk: 'low', riskText: 'Low', asks: 'never', asksText: 'no', confirmationShows: 'the pending list is the review',
    undo: 'withdraw while queued (existing)', mustNever: 'send drafts on their own',
  },
  // Section 6.5 #2: not an owner action. The agent's own push or PR write, held while a fix from a failed check runs, in every mode including Bypass.
  'agent-push-held': {
    action: 'Agent push or pull request write during a fix reply', risk: 'high', riskText: 'High (held in every mode, including Run without asking)', asks: 'always', asksText: 'yes',
    confirmationShows: 'the command, with the reason "You asked to review fixes before they are pushed"',
    undo: 'the Allow on the card still works', mustNever: 'run unasked while the flag is set',
  },
};

const ORDER: Readonly<Record<ShipRisk, number>> = { none: 0, low: 1, medium: 2, high: 3 };
const maxRisk = (a: ShipRisk, b: ShipRisk): ShipRisk => (ORDER[b] > ORDER[a] ? b : a);

export interface ShipDecision {
  risk: ShipRisk;
  /** The owner is asked before it runs (beyond the sheet, for Commit). */
  asks: boolean;
  /** High: Review, then hold `REVIEW.holdMs` before the Allow works. */
  hold: boolean;
  /** The word of the approval card ("Medium risk"); empty for `none`. */
  word: string;
}

/** What raises each action above its base level (a context flag that is absent or false raises nothing). */
const ESCALATIONS: Readonly<Partial<Record<ShipActionId, Readonly<Partial<Record<ShipEscalation, ShipRisk>>>>>> = {
  commit: { 'protected-branch': 'medium', 'secret-finding': 'high' },
  'open-pr': { 'public-repo': 'high' },
  'send-failure': { 'third-send': 'medium' },
};

/** Sends of a fix to the agent for one PR; the button asks first from this one on ("The agent has tried 3 times on this PR."). */
const THIRD_SEND = 3;

/**
 * The risk and friction of one action in one situation. Owner actions are never softened by Bypass (Decision 13), so no permission mode
 * is an input. A secret finding on a commit is High with the hold, whatever the branch.
 */
export function shipDecision(action: ShipActionId, ctx: ShipContext = {}): ShipDecision {
  const row = ROWS[action];
  const sendNumber = ctx.sendNumber ?? 0;
  const flags: ShipContext = { ...ctx, 'third-send': ctx['third-send'] === true || (action === 'send-failure' && sendNumber >= THIRD_SEND) };
  let risk = row.risk;
  for (const [flag, level] of Object.entries(ESCALATIONS[action] ?? {}) as [ShipEscalation, ShipRisk][]) if (flags[flag] === true) risk = maxRisk(risk, level);
  const asks = row.asks === 'always' ? true : row.asks === 'never' ? false : ORDER[risk] > ORDER[row.risk];
  return { risk, asks, hold: risk === 'high', word: risk === 'none' ? '' : APPROVAL_FLOW.copy.risk[risk] };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The closed list of git and gh commands IDX itself may run (spec section 7 "Checks behind the table"), as data. The pure matcher that
// reads it is `ship-allow.ts`; the host wraps it as `assertShipGitAllowed` and every git or gh command goes through it.
// ---------------------------------------------------------------------------------------------------------------------------------

export const SHIP_ALLOW = {
  git: {
    /** Read-only verbs (one argument shape each is checked by the matcher; flags that write or run programs are refused). */
    read: ['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'check-attr', 'merge-base'] as readonly string[],
    /** Read verbs may not carry these (they write a file, run a configured program, or read outside the repository). */
    readRefused: ['--output', '--ext-diff', '--no-index', '--open-files-in-pager', '--exec', '-O'] as readonly string[],
    /** `symbolic-ref [--short] [-q] <name>` and `remote get-url <name>`: reads only. */
    symbolicRefFlags: ['--short', '-q', '--quiet'] as readonly string[],
    /** IDX-1166 lane C: the only two settings IDX reads with `git config --get` (who a commit would be made as). */
    identityKeys: ['user.name', 'user.email'] as readonly string[],
    /** `apply` flags: a patch from stdin (`-`) onto the working tree only. Never `--cached`, `--index`, `-3`. */
    applyFlags: ['--check', '-R', '--reverse'] as readonly string[],
    /** The write shapes, written the way they are run. `<paths>` / `<name>` / `<branch>` are filled and checked by the matcher. */
    writes: {
      add: 'add -- <paths>',
      commit: 'commit -F - --only -- <paths>',
      switchNew: 'switch -c <name>',
      branchRename: 'branch -m <new> | branch -m <old> <new> (unpushed only)',
      push: 'push -u origin <branch>',
      undoCommit: 'reset --soft HEAD~1 (only from undoCommit, with the sha check)',
      switchBack: 'switch <branch> (only to go back after a commit on a new branch was stopped by a hook)',
      identity: 'config --get user.name | user.email (a read)',
    },
    /** Environment of every git command IDX runs. Literal pathspecs so a file named `[id].tsx` or `*.md` is that file, never a pattern. */
    env: { GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C', GIT_LITERAL_PATHSPECS: '1' } as Readonly<Record<string, string>>,
    /** A branch or path word: no leading `-` or `+`, no `:` (a refspec), no `..`, no spaces or control characters. */
    branchPattern: /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/,
    branchMaxChars: 200,
  },
  gh: {
    repoViewFields: ['nameWithOwner', 'visibility', 'defaultBranchRef', 'url'] as readonly string[],
    prViewFields: ['number', 'state', 'statusCheckRollup', 'url', 'isDraft', 'title', 'headRefName', 'baseRefName', 'headRefOid', 'mergedAt', 'closedAt'] as readonly string[],
    prChecksFields: ['name', 'state', 'bucket', 'link', 'workflow', 'startedAt', 'completedAt'] as readonly string[],
    /** `pr create` flags: each once, in any order. `--body-file` is always `-` (the body comes on stdin). Never `--dry-run`, `--web`, `--fill*`. */
    prCreateFlags: ['--base', '--head', '--title', '--body-file', '--draft'] as readonly string[],
    shapes: {
      repoView: 'repo view --json <fields>',
      prView: 'pr view [<number>] --json <fields>',
      prChecks: 'pr checks [<number>] --json <fields>',
      prCreate: 'pr create --base <b> --head <h> --title <t> --body-file - [--draft]',
      runViewFailed: 'run view <id> --log-failed',
      runRerunFailed: 'run rerun <id> --failed',
    },
    /** Same switches as `links-service.ts` `defaultRunGh`: never prompt, page or check for updates. IDX never starts a sign-in. */
    env: { GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1' } as Readonly<Record<string, string>>,
    /** Sub-commands that could sign in or change credentials: named only so the refusal can say why. They are refused like everything not listed. */
    credentialCommands: ['auth', 'config', 'secret', 'ssh-key', 'gpg-key', 'token', 'api', 'extension', 'alias'] as readonly string[],
  },
  /** git sub-commands that rewrite history or reach credentials: named only so the refusal can say why. Refused like everything not listed. */
  gitHistoryVerbs: ['rebase', 'filter-branch', 'filter-repo', 'replace', 'reflog', 'gc', 'prune', 'update-ref', 'cherry-pick', 'revert', 'merge', 'pull', 'fetch', 'clean', 'checkout', 'restore', 'stash', 'tag'] as readonly string[],
  gitCredentialVerbs: ['credential', 'config', 'remote', 'submodule'] as readonly string[],
} as const;

// ---------------------------------------------------------------------------------------------------------------------------------
// Secret check before a commit (spec section 7). `secret-scan.ts` reads these; the seed list lives here so it can be extended in one place.
// ---------------------------------------------------------------------------------------------------------------------------------

export interface SecretPattern { id: string; label: string; /** RegExp source. Flags are in `flags`. */ re: string; flags: string }

// ---------------------------------------------------------------------------------------------------------------------------------

/** Numbers the word builders need; `REVIEW` re-exports them where lanes read them. */
const LIMITS = { maxQuotedLines: 6, bodyTurnsMax: 8, prWhatMax: 8, prFilesMax: 30, subjectMax: 72, errorChars: 300 } as const;
const AGENT_NOTE = {
  head: 'Note from IDX: since your last reply the owner undid some of your changes.',
  tail: 'Re-read these files before editing them again.',
} as const;

interface CommentForText { path: string; line: number; endLine: number; removed?: boolean; quoted: readonly string[]; text: string }
const commentsHead = (n: number): string => `Review comments on your changes (${n}). Address each one, then reply with what you changed for each number.`;
const commentItem = (n: number, c: CommentForText): string => {
  const range = c.endLine > c.line ? `lines ${c.line}-${c.endLine}` : `line ${c.line}`;
  const quoted = c.quoted.length > LIMITS.maxQuotedLines ? [...c.quoted.slice(0, LIMITS.maxQuotedLines), '…'] : [...c.quoted];
  const indent = (s: string): string => s.split('\n').map((l) => `   ${l}`).join('\n');
  return `${n}. ${c.path}, ${range}${c.removed === true ? ' (removed lines)' : ''}:\n${[...quoted.map((q) => `> ${q}`), c.text].map(indent).join('\n')}`;
};

/** Rows of the turn-end card and the Changes view that the host and the windows read the same way. */
/** ticket 1918: how each command in the pull request text ended. */
const CHECK_WORDS: Readonly<Record<CheckState, string>> = { passed: 'passed', failed: 'failed', unfinished: 'not finished', unknown: 'result not known', stale: 'edited after' };

export const REVIEW = {
  /** Section 7: every action's risk, ask and undo, as data. */
  safety: ROWS,
  /** The order the table is read in (the spec's, with the held agent push last). */
  safetyOrder: ['accept', 'revert-hunk', 'revert-file', 'revert-untracked', 'undo-turn', 'create-branch', 'commit', 'push', 'open-pr', 'rerun-checks', 'send-failure', 'send-comments', 'agent-push-held'] as readonly ShipActionId[],
  /** Owner actions ask the same in every permission mode (Decision 13): Bypass changes nothing here. */
  bypassChangesOwnerActions: false,
  /** High risk: Review, then hold this long before the Allow works (same as the approval card). */
  holdMs: SERIOUS_APPROVAL.holdMs,
  /** The button asks first from this send of a fix to the agent (for one PR). */
  askFromSend: THIRD_SEND,
  /** Reason on the held card of the agent's own push or PR write during a fix turn, in every mode including Bypass. */
  shipHoldReason: 'You asked to review fixes before they are pushed',
  /** Section 6.5 #2: the commands held while a fix runs. Matched by the host with `splitCommand`. */
  shipHold: { git: ['push'] as readonly string[], gh: ['pr create', 'pr edit', 'pr merge', 'pr ready'] as readonly string[], category: 'always-ask' as const, level: 'serious' as const },

  allow: SHIP_ALLOW,

  /** Decision 17 / section 5.2: protected = these (Bypass's own list plus `dev` and `release/*`) plus the remote's default branch. A chat copy's `idx/…` branch never is. */
  protectedBranches: [...BYPASS_HELD.protectedBranches, 'dev', 'release/*'] as readonly string[],
  chatCopyBranchPrefix: 'idx/',
  /** Section 2: a change above either number is a "Large change" and Review opens with files folded. */
  largeFiles: 20,
  largeLines: 1500,
  /** Section 3: a text file over this many changed lines shows its first `firstLinesShown` and "Show all". */
  maxLinesShown: 5000,
  firstLinesShown: 500,
  /** Unchanged runs over this many lines fold. */
  foldUnchangedOver: 8,
  /** Panel width at which the file list becomes a left column and Split is the default; below `unifiedBelow` Split is disabled. */
  splitAt: 1100,
  unifiedBelow: 1000,
  /** Window width below which Changes opens as an overlay; the docked width at the owner's size; overlay width. */
  overlayBelow: 1920,
  dockedWidth: 760,
  overlayWidth: { maxPx: 900, vw: 92 },
  /** Changes refreshes at most this often while the turn runs and the view is visible. */
  refreshMs: 5000,
  /** Generated files fold by default (names, directories and globs) or when `git check-attr linguist-generated` says so. */
  generated: ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'Cargo.lock', 'poetry.lock', '*.min.js', '*.map', 'dist/', 'build/', '__snapshots__/', '*.snap'] as readonly string[],
  /** A shell step of the chat counts as a "check run in the chat" when its command matches (rules only, no model). */
  checkCommands: 'test|typecheck|lint|check|build',
  /** Per-turn copies and the shadow store keep their own limits; these are re-exported so lanes read one place. */
  maxFilesPerTurn: DIFFS.maxFilesPerTurn,
  maxTurnsPerSession: DIFFS.maxTurnsPerSession,
  maxFileBytes: DIFFS.maxFileBytes,
  snapshotRetentionDays: SNAPSHOTS.retentionDays,
  /** Revert undo copies kept per chat. */
  undoCopiesPerChat: 20,
  /** IDX-1166 lane B host numbers (reading git, file modes, scan limits), named so no host file holds a bare number. */
  host: {
    /** `git show` exits with this code when the path is not in the commit. */
    gitMissingExitCode: 128,
    /** File mode written for a file git marks executable / not executable (mode 100755 / 100644). */
    executableFileMode: 0o755,
    plainFileMode: 0o644,
    /** Permission bits kept when a file's mode is copied (setuid and the like included). */
    fileModeMask: 0o7777,
    /** Accepted marks kept per chat. */
    maxMarksPerChat: 5000,
    /** Output cap of a one-line `git show` (the commit time). */
    gitOneLineMaxBytes: 1024,
    /** IDX-1349: git reads of "since last commit" run this many at a time (one at a time took 210 ms for 6 files: 22 git processes in a row). */
    readConcurrency: 8,
    msPerSecond: 1000,
    /** Directory levels walked up to find the real folder of a path. */
    maxAncestorWalk: 4096,
    /** Recent messages looked at to find the turn's summary row. */
    summaryScanMessages: 40,
  },

  /** Line comments (section 4). */
  comments: { maxQuotedLines: LIMITS.maxQuotedLines, maxRangeLines: 200, textMaxChars: 4000, maxPerChat: 200 },
  /** Commit and pull request drafts (section 5). */
  commit: { subjectMax: LIMITS.subjectMax, bodyTurnsMax: LIMITS.bodyTurnsMax, prWhatMax: LIMITS.prWhatMax, prFilesMax: LIMITS.prFilesMax, newBranchSlugMax: 40, hookOutputLines: 40, baseCandidatesMax: 12 },

  /** Checks back into the chat (section 6). */
  checks: {
    /**
     * While a check is pending and this is the one visible, focused chat.
     * At most one polled pull request uses this; every other polled pull request uses `idlePollMs`.
     * PR state with no check pending uses `JIRA_LINKS.gh.pollMs`.
     */
    pollMs: 10_000,
    /** Pending checks on every pull request that is not the one visible, focused chat. 3 minutes keeps 19 of these, plus one fast poll, under 1,500 `gh` calls an hour. */
    idlePollMs: 180_000,
    /** ticket 1967: a chat being opened reads its pull request again once the last read is older than this. */
    freshMs: 60_000,
    /** Stop polling this long after the last push. */
    stopAfterMs: 6 * 60 * 60_000,
    /** At most this many PRs polled at once (oldest-pushed dropped first). */
    maxPolled: 20,
    /** Lines of each failing check's log, and the total across checks. */
    logLines: 120,
    logChars: 6000,
    /** `gh` failing this many times in a row stops the polling ("Checks unavailable: <reason>"). */
    failuresBeforeStop: 3,
    /** First characters of gh's own error shown when a write fails. */
    errorChars: LIMITS.errorChars,
    /** `gh pr checks --json` fields. */
    fields: 'name,state,bucket,link,workflow,startedAt,completedAt',
  },

  /** Secret check seed list (section 7); each finding shows file, line and the match masked. */
  secretPatterns: [
    { id: 'private-key', label: 'Private key', re: '-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----', flags: '' },
    { id: 'aws-access-key', label: 'AWS access key id', re: '\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b', flags: '' },
    { id: 'github-token', label: 'GitHub token', re: '\\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})', flags: '' },
    { id: 'slack-token', label: 'Slack token', re: '\\bxox[abprs]-[A-Za-z0-9-]{10,}', flags: '' },
    { id: 'api-key', label: 'API key', re: '\\bsk-[A-Za-z0-9_-]{20,}', flags: '' },
    // `api_key = "…"`, `"password": "…"`, `secretToken: '…'`: a name that starts with api, secret, token or password and a quoted value of 16 or more characters.
    { id: 'assigned-secret', label: 'Secret assigned in code', re: '\\b(?:api|secret|token|password)[\\w-]*["\']?\\s*[:=]\\s*["\'][^"\'\\s]{16,}["\']', flags: 'i' },
  ] as readonly SecretPattern[],
  /** Files that are never exempt by name even when the content looks harmless: `APPROVALS.secretNames` plus `.env` and `.env.*`; `!` entries of `SNAPSHOTS.defaultExcludes` are the exceptions. */
  secretNames: APPROVALS.secretNames,
  secretExceptions: SNAPSHOTS.defaultExcludes.filter((e) => e.startsWith('!')).map((e) => e.slice(1)) as readonly string[],

  /** Words. Plain, and the same on the desktop and both phone apps. Builders return the exact text the spec shows. */
  copy: {
    // ---- shared ----
    tabLabel: 'Changes',
    review: 'Review',
    /** IDX-1259 polish: named after the panel tab it opens (Changes), the same words on every surface. */
    openDiff: 'Open changes',
    undo: 'Undo',
    notNow: APPROVAL_FLOW.copy.notNow,
    risk: APPROVAL_FLOW.copy.risk,
    // ---- 2. the turn-end card ----
    /** Ticket 1798 and 1918: the answer's result block once its changes were undone. */
    answerChip: {
      undone: (n: number): string => `Undone · ${n} ${n === 1 ? 'file' : 'files'} put back`,
    },
    card: {
      files: (n: number): string => `${n} ${n === 1 ? 'file' : 'files'} changed`,
      large: 'Large change',
      partlyReverted: (n: number, reverted: number): string => `${n} ${n === 1 ? 'file' : 'files'} changed · ${reverted} undone`,
      revertedWord: 'Undone',
      /** Accept stages a change: the card counts the files with something accepted, and the commit sheet starts from them. */
      accepted: (n: number): string => `${n} reviewed`,
      /** After a partial commit: the files the commit left out, said on the card with the way to commit them. */
      notCommitted: (n: number): string => `${n} ${n === 1 ? 'file' : 'files'} not committed`,
      committedMark: (sha: string): string => `Committed ${sha}`,
      undone: (n: number): string => `Undone · ${n} ${n === 1 ? 'file' : 'files'} put back`,
      unknownEdits: 'This agent did not report file edits',
      showUncommitted: 'Show uncommitted changes',
      uncommitted: (branch: string): string => `Uncommitted on ${branch}`,
      committed: (sha: string, branch: string): string => `Committed ${sha} on ${branch}`,
      undoCommit: 'Undo commit',
      /** The head's "put this turn's files back" action. It is not "Undo": the footer's Undo commit would read as the same thing. */
      /** The card's overflow. Discard lives here so it does not sit beside Review. */
      more: 'More',
      /** After a commit: the files' undo, in the reply's ... menu. */
      undoFiles: 'Undo this turn',
      pushed: (remoteBranch: string): string => `Pushed to ${remoteBranch}`,
      prRunning: (n: number, done: number, total: number): string => `PR #${n} · Checks running ${done} of ${total}`,
      prPassing: (n: number): string => `PR #${n} · Checks passed`,
      prFailing: (n: number, failing: number, names: readonly string[]): string => `PR #${n} · ${failing} ${failing === 1 ? 'check' : 'checks'} failing${names.length > 0 ? `: ${names.join(', ')}` : ''}`,
      prMerged: (n: number): string => `PR #${n} merged`,
      prClosed: (n: number): string => `PR #${n} closed`,
      commit: 'Commit…',
      pushAndOpenPr: 'Push and open PR…',
      /** The same button while an open pull request takes the push. */
      push: 'Push…',
      openPullRequest: 'Open pull request…',
      openPr: 'Open PR',
      sendFailure: 'Send failure to agent',
      /** ticket 2038: the iPhone's words for the same send, naming the agent. */
      sendFailingChecks: (agent = 'the agent'): string => `Send failing checks to ${agent}`,
      sendFailingAsk: 'Send failing checks?',
      sendFailingGo: 'Send',
      /** One send for everything waiting: the failing checks and the review comments not yet sent. */
      sendAll: (comments: number): string => `Send to agent (failure + ${comments} ${comments === 1 ? 'comment' : 'comments'})`,
      /** A fix from the last send is still running: the button says so, and still works (a send is allowed by the same rules). */
      fixRunning: 'Fix running… Send again',
      rerunFailed: 'Re-run failed checks',
      /** Actions that do not fit the row, full words, never a cut label. */
      moreActions: 'More',
      moreActionsHint: 'Opens the other actions',
      undoTheUndo: SNAPSHOTS.copy.undo,
      undoWorking: SNAPSHOTS.copy.working,
      moreFiles: 'more files',
    },
    // ---- the hover words of the PR chip (header, sidebar, Inbox, phone) ----
    chip: {
      running: (done: number, total: number): string => `Checks running ${done} of ${total}`,
      passed: 'Checks passed',
      failing: (n: number): string => `${n} ${n === 1 ? 'check' : 'checks'} failing`,
      /** The short word beside "#894" where there is room (Inbox Done row, phone). */
      short: { running: 'Checks running', passed: 'Checks passed', failing: 'Checks failing', none: 'No checks' },
      letAgentPush: 'Let the agent push',
    },
    // ---- 3. the Changes view ----
    scope: { turn: 'This reply', commit: 'Since last commit', chat: 'Whole chat' },
    scopeLabel: 'Changes scope',
    fileList: 'Show file list',
    scopeLatestTurn: 'Latest reply',
    scopeTurnPick: (n: number, files: number): string => `Reply ${n} · ${files} ${files === 1 ? 'file' : 'files'}`,
    scopeDisabled: { notGit: 'Not a git repository', couldNotCheck: 'Could not check this folder\'s git settings', snapshotsOff: 'Snapshots are off for this project', tooOld: 'The start of this chat is older than 30 days of snapshots' },
    chatReadOnly: 'Read only: undo in This reply or Since last commit',
    notFromChat: 'Not from this chat',
    notReviewed: (n: number): string => `Not reviewed (${n} ${n === 1 ? 'change' : 'changes'})`,
    untracked: 'Untracked',
    status: {
      added: { letter: 'A', word: 'Added' }, modified: { letter: 'M', word: 'Modified' }, deleted: { letter: 'D', word: 'Deleted' }, renamed: { letter: 'R', word: 'Renamed' },
    } as Readonly<Record<'added' | 'modified' | 'deleted' | 'renamed', { letter: string; word: string }>>,
    renamedFrom: (oldPath: string, path: string): string => `${oldPath} → ${path}`,
    split: 'Split', unified: 'Unified', wrap: 'Wrap', whitespace: 'Whitespace',
    tooNarrow: 'Too narrow for side by side',
    foldGenerated: 'Fold generated', collapseAll: 'Collapse all', openInEditor: 'Open in editor', fileMore: (path: string): string => `More for ${path}`,
    /** One verb for "I have looked at this", for a change, a file and a finished result. It writes nothing; the commit sheet can start from the reviewed files. */
    accept: WORDS.inbox.markReviewed, acceptFile: WORDS.inbox.markReviewed, accepted: WORDS.inbox.reviewed, unaccept: WORDS.inbox.unmarkReviewed,
    revert: 'Undo', revertFile: 'Undo file', deleteFile: 'Delete file', reverted: 'Undone',
    revertToast: (change: number, file: string): string => `Undid change ${change} in ${file}`,
    undoRevert: 'Undo the undo',
    needWhitespace: 'Show whitespace to undo',
    /** The card above lists files but there is no per-turn copy to compare with (the files were read from the folder, not reported by the tool): say so, and where they can be seen. */
    turnNotSaved: 'No line-by-line view of this reply',
    /** Review opened on "Since last commit" because this turn has no copy to compare with. */
    turnFellBack: 'No line-by-line view of this reply. Showing the changes since the last commit.',
    turnNotSavedWhy: 'No before-and-after for this reply. See “Since last commit”.',
    revertRefused: 'This file changed again after the reply. Undo it under “Since last commit”.',
    /** ticket 1934: a diff read from snapshots has no per-file copies to revert from. */
    revertByDiscard: 'To put these files back, use Undo this turn under the reply.',
    /** ticket 1934: Retry of a reply that changed files. */
    retry: {
      title: 'This reply changed files',
      about: 'Retrying runs the same message again. Put the files back first, or retry on top of them.',
      back: 'Put files back and retry',
      asIs: 'Retry as they are',
      cancel: 'Cancel',
      notSaved: 'not saved in the snapshot, so it cannot be put back',
      left: 'left as it is: the reply did not write it with its edit tools',
      noneOwn: 'No file here was written by the reply\'s edit tools.',
      blocked: 'Not every file can be safely put back. To choose files, use Undo under the reply, then Retry.',
      partial: 'Some files could not be put back, so nothing was sent. Use Undo under the reply, then Retry.',
    },
    /** IDX-1166 lane B: the other reasons a revert writes nothing. */
    revertErrors: {
      stale: 'The changes were updated since you looked at them. Reload them and try again.',
      noUndo: 'A copy to undo from could not be saved, so nothing was changed.',
      outside: 'That file is not inside this chat\'s folder.',
      notCreatedHere: 'This file was not created by this chat, so it is not deleted.',
      stagedInGit: 'This file is staged in git. Unstage it first, then undo it.',
      noSnapshot: 'A copy of the folder could not be saved first, so the file was not deleted.',
      notGit: 'This folder is not a git repository.',
      nothingToRevert: 'There is nothing to undo in that file.',
      cannotRevert: (path: string): string => `${path} cannot be undone here.`,
      /** IDX-1183: the same refusals with their reason and the way on, so the owner is never left guessing. */
      untrackedWhole: (path: string): string => `${path} is not in git, so a single change cannot be put back. Undo the whole file to delete it.`,
      tooLarge: (path: string): string => `${path} is too large to put back from here. Restore it with git.`,
      notText: (path: string): string => `${path} is not plain text, so one change cannot be put back. Undo the whole file instead.`,
    },
    showInSinceLastCommit: 'Show in Since last commit',
    untrackedRevert: 'This file is not in git; it will be deleted',
    unchangedLines: (n: number): string => `${n} unchanged lines`,
    binary: (before: string, after: string): string => `Binary file · ${before} → ${after}`,
    tooLarge: (size: string): string => `Too large to show (${size})`,
    showAllLines: (n: number): string => `Show all ${n.toLocaleString('en-US')} lines`,
    generatedRow: (add: number, del: number): string => `Generated · +${add.toLocaleString('en-US')} −${del.toLocaleString('en-US')} · Show`,
    emptyChat: 'No changes in this chat yet',
    emptyTurn: 'Nothing changed in this reply',
    notCommitted: (n: number): string => (n === 1 ? '1 file in the folder is not committed.' : `${n} files in the folder are not committed.`),
    nothingToCommit: 'Nothing to commit',
    upToDate: (branch: string): string => `Up to date with origin/${branch}`,
    commitsNotPushed: (n: number): string => `${n} ${n === 1 ? 'commit' : 'commits'} not pushed`,
    turnRunning: 'Reply running: changes so far',
    /** A running turn with nothing to diff yet. One line. The steps stay in the chat. */
    turnLive: 'No file changes yet',
    /** The two groups on the changes bar. */
    scopeGroup: 'Which changes',
    readGroup: 'How to read the diff',
    // ---- 4. line comments ----
    commentPlaceholder: 'Comment for the agent',
    commentAdd: 'Add',
    discardComment: 'Discard comment?',
    commentsReady: (n: number): string => `${n} ${n === 1 ? 'comment' : 'comments'} ready`,
    discard: 'Discard',
    sendToAgent: 'Send to agent',
    sendNow: APPROVAL_FLOW.copy.sendNow,
    sentAgo: (age: string): string => `Sent ${age}`,
    outdated: 'Outdated',
    resolve: 'Resolve', reopen: 'Reopen', delete: 'Delete',
    showResolved: (n: number): string => `Show resolved (${n})`,
    reviewCommentsBubble: (n: number): string => `Review comments (${n})`,
    toldTheAgent: (n: number): string => `Told the agent: ${n} ${n === 1 ? 'file' : 'files'} undone`,
    /** 4.3: the first sentence of the message the agent receives. */
    commentsHead,
    /**
     * 4.3: one numbered item. `quoted` = the exact line text of the commented lines (quoted up to `comments.maxQuotedLines`, then "> …");
     * `removed` = the comment is on the old side. Single line: "line 12", a range: "lines 20-24".
     */
    commentItem,
    /** 4.3: the whole message: head, a blank line, the items separated by blank lines. */
    commentsMessage: (items: readonly CommentForText[]): string => `${commentsHead(items.length)}\n\n${items.map((c, i) => commentItem(i + 1, c)).join('\n\n')}`,
    // ---- 4.4 the note after a revert or undo ----
    agentNote: {
      head: AGENT_NOTE.head,
      file: (path: string, turn: number): string => `${path}: whole file put back to before reply ${turn}.`,
      hunk: (path: string, change: number, of: number, from: number, to: number): string => `${path}: change ${change} of ${of} put back (lines ${from}-${to}).`,
      /** IDX-1166 lane B: the same two sentences for a revert in "Since last commit" (the file went back to the last commit, not to before a turn). */
      /** ticket 1918: a whole reply's files put back (Undo this turn, Rewind of files), and put in again. */
      turnBack: (path: string, quote: string): string => `${path}: put back to before the message "${quote}".`,
      turnAgain: (path: string): string => `${path}: the change that was put back is in the file again.`,
      commitFile: (path: string): string => `${path}: whole file put back to the last commit.`,
      commitHunk: (path: string, change: number, of: number, from: number, to: number): string => `${path}: change ${change} of ${of} put back to the last commit (lines ${from}-${to}).`,
      tail: AGENT_NOTE.tail,
      /** The note, a blank line, then the owner's own message. */
      build: (entries: readonly string[], message: string): string => `${AGENT_NOTE.head} ${entries.join(' ')} ${AGENT_NOTE.tail}\n\n${message}`,
    },
    // ---- 5. commit and pull request ----
    sheet: {
      branchCopy: (name: string): string => `On ${name} (chat copy)`,
      branchProtected: (name: string): string => `On ${name}: protected`,
      branchPlain: (name: string): string => `On ${name}`,
      newBranch: 'Commit to a new branch',
      commitOn: (name: string): string => `Commit on ${name}`,
      tickAll: 'Tick all',
      onlyThisChat: 'Only this chat\'s files',
      /** The files with something accepted in the Changes view: what the sheet starts from once anything was accepted. */
      onlyAccepted: (n: number): string => `Only reviewed (${n})`,
      commitN: (n: number): string => `Commit ${n} ${n === 1 ? 'file' : 'files'}`,
      confirmOnProtected: (name: string): string => `Commit on ${name}?`,
      secretsTitle: 'Possible secrets in these files',
      /** The word on a file row that holds a finding, and the question of the confirm that follows the banner (the banner already names the files). */
      secretWord: 'secret',
      secretsConfirm: 'Commit with these secrets?',
      secretLine: (path: string, line: number | null, kind: string, match: string): string => `${path}${line === null ? '' : `:${line}`} · ${kind} · ${match}`,
      messageSubject: 'Subject',
      messageBody: 'Message',
      subjectCount: (n: number, max: number): string => `${n}/${max}`,
      otherWriter: (chat: string): string => `${chat} is working in this folder. Wait for it, or start this work in a chat copy.`,
      committed: (sha: string, branch: string): string => `Committed ${sha} on ${branch}`,
      hookFailed: 'A git hook stopped the commit. Nothing was committed.',
      noIdentity: 'Git has no name and email for this folder. Set them with git config, then commit.',
      renameBranch: 'Rename branch',
      pushCannotUndo: 'Pushes cannot be undone from IDX',
    },
    /** ticket 1918: a file the folder shows as changed that no edit of the agent reported. */
    changedInFolder: { word: 'Changed in this folder', why: 'Something else may have changed this file, so it is not counted for this chat.' },
    foundOnDisk: { word: 'Found on disk', why: 'Changed during this reply, not by an edit the agent reported. Undo this turn on the reply puts it back.' },
    ship: {
      push: 'Push and open PR',
      openPr: 'Open PR',
      /** An open pull request already takes this branch: only the push runs. */
      pushToPr: (n: number): string => `Push to PR #${n}`,
      prHasBranch: (n: number): string => `PR #${n} already has this branch.`,
      sends: (repo: string): string => `This sends to ${repo} on GitHub:`,
      allowThis: 'Allow this?',
      draft: 'Open as draft',
      public: 'public',
      private: 'private',
      noKey: 'No ticket key',
      keyHint: 'This repository\'s PR titles need a key, like IDX-123',
      openWithoutKey: 'Open without a key',
      rejected: 'The remote branch has commits this one does not. Pull and merge by hand, then push again.',
      closePr: 'Close PR',
      ghMissing: 'gh is not installed',
      ghSignedOut: 'gh is not signed in: run gh auth login in a terminal',
      /** The first `checks.errorChars` characters of gh's own error. */
      ghError: (message: string): string => message.slice(0, LIMITS.errorChars),
      /** The PR body (5.6). Files: the first `commit.prFilesMax`, then "and n more". */
      body: (b: { title: string; what: readonly string[]; files: readonly { path: string; add: number; del: number }[]; add: number; del: number; checks: readonly { command: string; state: CheckState }[] }): string => {
        const shown = b.files.slice(0, LIMITS.prFilesMax);
        const rest = b.files.length - shown.length;
        return [
          // The host writes the title above the description (GitHub shows it as the heading), so the description does not open by repeating it.
          'What changed', ...b.what.slice(0, LIMITS.prWhatMax).map((w) => `- ${w}`), '',
          `Files: ${b.files.length} (+${b.add} −${b.del})`, ...shown.map((f) => `- ${f.path} +${f.add} −${f.del}`), ...(rest > 0 ? [`- and ${rest} more`] : []), '',
          b.checks.length > 0 ? `Checks run in the chat: ${b.checks.map((c) => `${c.command} (${CHECK_WORDS[c.state]})`).join(', ')}` : 'No check ran in the chat', `Chat: ${b.title} (IDX)`,
        ].join('\n');
      },
      /** The commit subject (5.3): `<KEY> <chat title>`, trimmed to 72 with "…". */
      subject: (title: string, key: string | null): string => {
        const s = key === null || title.toUpperCase().startsWith(key.toUpperCase()) ? title : `${key} ${title}`; // a title that already starts with the key is not given it twice
        return s.length > LIMITS.subjectMax ? `${s.slice(0, LIMITS.subjectMax - 1)}…` : s;
      },
      /** The commit body (5.3): one line per turn (max 8), a blank line, then the file totals. */
      commitBody: (turns: readonly string[], files: number, add: number, del: number): string => `${turns.slice(0, LIMITS.bodyTurnsMax).join('\n')}${turns.length > 0 ? '\n\n' : ''}Files: ${files} (+${add} −${del})`,
    },
    // ---- 6. checks back into the chat ----
    checksList: { open: 'Open', failingFirst: 'Failing first', unavailable: (reason: string): string => `Checks unavailable: ${reason}` },
    notify: (n: number, failing: number): string => `PR #${n}: ${failing} ${failing === 1 ? 'check' : 'checks'} failing`,
    rerun: { confirm: (id: string): string => `gh run rerun ${id} --failed`, cost: 'This uses GitHub Actions minutes' },
    /** `n` = sends already made. The one being asked about is the next, so both numbers are said (IDX-1183: "tried 2 times" on the 3rd send read as the 2nd try). */
    thirdSend: (n: number): string => `The agent has already tried ${n} times on this PR. This would be try ${n + 1}. Send again?`,
    /** `tries` = sends made for this PR, this one included, so the count is visible after the press too. */
    fixSent: (ago: string, tries?: number): string => `Fix sent ${ago === 'now' ? 'just now' : `${ago} ago`}${tries !== undefined && tries > 0 ? ` · try ${tries}` : ''} · waiting for the agent`,
    whatAgentGets: 'What the agent gets',
    /** 6.4: exactly what the agent is told. `logs` = the last lines of each failing check's log (already capped by the host). */
    failureReport: (r: { number: number; title: string; branch: string; sha: string; total: number; failed: readonly { name: string; state: string; link: string; log?: string }[] }): string => {
      const items = r.failed.map((c, i) => `${i + 1}. ${c.name}: ${c.state}. ${c.link}${c.log !== undefined && c.log !== '' ? `\n   Last lines of the log:\n${c.log.split('\n').map((l) => `   ${l}`).join('\n')}` : ''}`);
      return [
        `The pull request checks failed. PR #${r.number} "${r.title}", branch ${r.branch}, commit ${r.sha}.`, '',
        `Failed checks (${r.failed.length} of ${r.total}):`, ...items, '',
        'Fix the cause on this branch and run the same check locally if you can. Do not push and do not change the pull request: stop when the fix is ready and say what you changed. The owner will review and push.',
      ].join('\n');
    },
    // ---- 9. phone ----
    phone: { fromTheMac: 'Commit and push from the Mac' },
  },
} as const;

export type ShipRiskWord = (typeof REVIEW.copy.risk)[keyof typeof REVIEW.copy.risk];

/**
 * IDX-1166 (lane E): the words of the turn-end card's ship row, the Commit and Ship sheets, the checks list and the fix-it confirms that
 * `REVIEW.copy` does not already have. Same rule: plain words, here and nowhere else.
 */
export const SHIP_UI = {
  /** A second surface of the same chat opening in one window does not ask the host again within this time. */
  askAgainMs: 5_000,
  /** How often "Fix sent 4m ago" re-reads the clock. */
  fixTickMs: 30_000,
  /** A branch chip longer than this gives up its middle. */
  branchChipChars: 28,
  /** A branch inside a status sentence (the turn-end card) gives up its middle only past this many characters; the line truncates when it overflows. */
  statusBranchChars: 48,
  commitSheet: 'Commit',
  shipSheet: 'Push and open PR',
  branch: 'Branch',
  remote: 'Remote',
  base: 'Base',
  head: 'From',
  commits: 'Commits',
  commitsNone: 'Nothing to send: this branch has no commits yet',
  files: 'Files',
  title: 'Title',
  body: 'Description',
  loading: 'Reading the folder…',
  planFailed: 'Could not read this folder',
  retry: 'Try again',
  newBranchName: 'New branch name',
  noFilesTicked: 'Tick at least one file',
  messageNeeded: 'Write a subject',
  branchChoice: 'Where the commit goes',
  ahead: (n: number): string => `${n} ahead`,
  behind: (n: number): string => `${n} behind`,
  checksHead: 'Checks',
  noChecks: 'No checks reported yet',
  duration: (s: number): string => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`),
  checkWord: { pass: 'Passed', fail: 'Failing', pending: 'Running', skipping: 'Skipped', cancel: 'Cancelled' } as Readonly<Record<'pass' | 'fail' | 'pending' | 'skipping' | 'cancel', string>>,
  committedToast: (sha: string, branch: string): string => `Committed ${sha} on ${branch}`,
  undoneToast: (sha: string): string => `Undid commit ${sha}. The files are still changed.`,
  undoCommitFailed: 'Could not undo the commit',
  prOpened: (n: number): string => `Opened PR #${n}`,
  keyTitleHint: 'Start the title with the ticket key',
  undoHead: 'Undo this turn?',
  undoWhat: 'Puts the files this reply changed back to how they were before it.',
  undoNone: 'Nothing in this reply can be put back',
  rerunHead: 'Re-run the failed checks?',
  sendFixHead: 'Send the failure to the agent?',
  sendFixWhat: 'The agent gets the failed checks and the end of their logs. It will not push.',
  heldPush: 'The agent\'s own push is held while this fix runs. You push when you are happy with it.',
  fixing: 'Waiting for the agent',
  openChanges: 'Open Changes',
  protectedHead: (branch: string): string => `${branch} is a protected branch. Nothing is pushed to it from here: commit to a new branch first.`,
  restoreHere: 'Restore to here',
  restoreHereTip: 'Go back to this message: put the files back and drop what came after',
  moreCommits: (n: number): string => `and ${n} more`,
  notGitFolder: 'This folder is not a git repository',
  gitUnavailable: 'Git did not answer',
  privateRepo: 'private',
  internalRepo: 'internal',
  publicWarn: (repo: string): string => `${repo} is public. Anyone can read what you send.`,
  repoLine: (repo: string, visibility: string): string => `${repo} · ${visibility}`,
} as const;

// ---------------------------------------------------------------------------------------------------------------------------------
// IDX-1166 lane C: the host side of committing, pushing, opening a pull request and reading its checks. Numbers and plain words in one place.
// ---------------------------------------------------------------------------------------------------------------------------------

export const SHIP_HOST = {
  /** A plan (the token `git.commitPlan` / `pr.plan` hand out) is good for this long, and only while the folder and branch still match it. */
  plan: { ttlMs: 30 * 60_000, tokenBytes: 16 },
  /** `settings` rows: the last base used in a project, and the remembered "Open as draft" (spec 5.4). */
  settings: { basePrefix: 'ship:base:', draftPrefix: 'ship:draft:' },
  /** The `gh` the host runs: `JIRA_LINKS.gh.binary`, unless the host runs with a scratch data folder (under the OS temp folder) and this variable names a fake. */
  ghBinaryEnv: 'IDX_GH_BINARY',
  /** Time limits (ms) and output caps (bytes). A push can take a while; reads must not. */
  limits: {
    gitMs: 30_000, pushMs: 120_000, ghReadMs: 8_000, ghWriteMs: 60_000, logMs: 30_000, outputBytes: 4_000_000, scanBytes: 1_000_000, stderrBytes: 64_000,
    /** A file whose first bytes hold a NUL is binary (not read as text by the secret check). */
    binaryProbeBytes: 8000,
    /** The shas of its own commits kept per chat. */
    keptCommits: 50,
    /** Output caps of the small reads: a count of commits, the commits of a plan, a numstat. */
    countBytes: 100_000, dirtyFilesMax: 2_000, logBytes: 200_000, statBytes: 1_000_000,
    /** `git diff -- <paths>` is run in groups of this many paths. */
    pathsPerDiff: 200,
    /** Messages of a chat read for the turn lines and the commands. */
    messagesRead: 3000,
    /** A command shown in the PR body is cut to this many characters. */
    commandChars: 80,
    msPerSecond: 1000,
  },
  /** The branch name tried when a checks run link names no run (nothing to fetch). */
  runLink: /\/actions\/runs\/([0-9]{1,18})(?:\/|$|\?)/,
  /** Words for refusals. Plain; the first thing a person reads when a ship step cannot run. Nothing has changed when one of these is shown. */
  copy: {
    notGit: 'This folder is not a git repository.',
    ownProgram: 'This folder sets its own git filter or signing program; commit it in your terminal.',
    settingsUnchecked: 'Could not check this folder\'s git settings, so nothing was run.',
    detached: 'This folder is not on a branch. Pick a branch, then try again.',
    conflicts: 'This folder has files with merge conflicts. Resolve them by hand, then try again.',
    noRemote: 'This repository has no remote called origin, so there is nowhere to push.',
    noNetwork: 'Could not reach the remote. Check the network, then try again.',
    onlyGithub: 'Only GitHub through gh is supported',
    noPlan: 'Open Commit again: there is no plan to commit from.',
    noPrPlan: 'Open Push and open PR again: there is no plan to open from.',
    planForged: 'Something changed. Open Commit again.',
    planStale: 'The files or the branch changed since the plan was made. Open it again.',
    prGone: 'That pull request could not be confirmed as open, so nothing was pushed. Check what will be sent and try again.',
    planExpired: 'The plan is out of date. Open it again.',
    notInPlan: (path: string): string => `${path} was not in the plan. Open Commit again.`,
    outsideFolder: (path: string): string => `${path} is not inside this chat's folder.`,
    badMessage: 'The subject must be one line.',
    protectedNeedsConfirm: (branch: string): string => `${branch} is protected. Commit on it only after confirming, or commit to a new branch.`,
    secretsFound: (n: number): string => `${n} possible ${n === 1 ? 'secret' : 'secrets'} in the files to commit. Review them, then commit again.`,
    scanFailed: (why: string): string => `The check for secrets could not run (${why}), so nothing was committed.`,
    couldNotCheck: 'Could not be checked',
    nothingTicked: 'Tick at least one file.',
    nothingToCommit: 'Nothing to commit.',
    commitFailed: (tail: string): string => `Git could not commit:\n${tail}`,
    undoNotOurs: 'Only the last commit made from this chat can be undone.',
    undoMoved: 'There are newer commits, so this one cannot be undone here.',
    undoPushed: 'That commit is already pushed. Pushes cannot be undone from IDX.',
    undoNoParent: 'This is the first commit in the repository; it cannot be undone from here.',
    renamePushed: 'This branch is already pushed, so its name is fixed.',
    renameProtected: 'A protected branch is never renamed.',
    onProtectedHead: (branch: string): string => `${branch} is protected. Commit to a new branch first, then open the pull request from it.`,
    noCommits: 'There are no commits on this branch that the base does not have.',
    keyNeeded: 'This repository\'s PR titles need a key, like IDX-123. Put it at the start of the title, or choose to open without one.',
    publicNeeded: 'This repository is public. Review it, then confirm.',
    noPr: 'This chat has no open pull request.',
    noFailing: 'No checks are failing.',
    thirdSendNeeded: (n: number): string => `The agent has already tried ${n - 1} times on this PR. This would be try ${n}. Send again?`,
    nothingToRerun: 'No failed check has a GitHub Actions run to re-run.',
    pushRejected: 'The remote branch has commits this one does not. Pull and merge by hand, then push again.',
    prExists: 'This branch already has a pull request.',
    notAllowed: (why: string): string => `Not allowed: ${why}`,
    gone: 'That chat is gone.',
  },
  /** The words of gh's own errors, matched on its output (lower-case). */
  ghSignedOut: ['gh auth login', 'not logged in', 'authentication required', 'http 401', 'bad credentials', 'requires authentication', 'gh_token'] as readonly string[],
  ghNoGithub: ['none of the git remotes', 'not a github', 'known github host', 'no github'] as readonly string[],
  netWords: ['could not resolve host', 'could not resolve hostname', 'error connecting', 'dial tcp', 'network is unreachable', 'connection timed out', 'connection refused', 'unable to access', 'operation timed out', 'no route to host', 'timeout', 'timed out'] as readonly string[],
  rejectedWords: ['non-fast-forward', 'fetch first', '[rejected]', 'failed to push some refs', 'updates were rejected'] as readonly string[],
  hookWords: ['hook'] as readonly string[],
  identityWords: ['author identity unknown', 'empty ident name', 'please tell me who you are', 'unable to auto-detect email'] as readonly string[],
  /** A ticket key at the start of a title, or anywhere in a branch or chat title (the same shape as `JIRA_LINKS.keyPattern`). */
  keyAtStart: /^[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,6}(?=$|[\s:\]\-)])/,
  keyAnywhere: /(?:^|[^A-Za-z0-9_])([A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,6})(?![A-Za-z0-9_])/,
  /** How the poller backs off after a failed read: the wait doubles per failure in a row, up to this. */
  backoffMaxMs: 10 * 60_000,
} as const;
