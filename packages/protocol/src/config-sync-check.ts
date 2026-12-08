/**
 * IDX-520: "Sync check", the first slice of layer sync. A list in Settings ▸ Diagnostics of places where the layers (git, chats, the
 * ticket tracker, the docs) have drifted apart. Read-only and rules only: no model, no write to git or Jira, no credential needed for
 * three of the four rules. One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */
export const SYNC_CHECK = {
  /** The Labs row (`LABS.features`, config.ts). */
  labId: 'diagnostics.sync-check',
  /** Rule ids, in the order the list shows them. */
  rules: ['commit-no-key', 'chat-no-pr', 'merged-not-done', 'docs-missing'] as const,
  /** Merged work is the commits on the project's default branch (first parent) of the last `windowDays`, newest `maxCommits` of them. */
  windowDays: 14,
  maxCommits: 200,
  /** Folders checked per run (the first N the Labs switch allows) and chats looked at per run. */
  maxProjects: 12,
  maxChats: 60,
  /** A chat is judged only when it has been quiet this long (a chat still being worked on has not "forgotten" its PR yet). */
  chatQuietMs: 60 * 60_000,
  /** A run is reused for this long; "Check again" asks for a new one (never faster than `minRerunMs`). */
  cacheMs: 2 * 60_000,
  minRerunMs: 10_000,
  /** Findings kept per rule (the rest are counted in `more`). */
  maxPerRule: 25,
  /** Jira lookups per run (one read-only GET per distinct ticket key), and how many run at once. */
  maxJiraLookups: 20,
  jiraConcurrency: 3,
  git: { timeoutMs: 8_000, maxBufferBytes: 8 * 1024 * 1024, concurrency: 2 },
  /** A ticket key in a subject: letters/digits/_, a dash, digits, not glued to a letter or digit before it or after it (a following dash is fine: branch names read IDX-1-slug). */
  keyInText: /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,6}(?![A-Za-z0-9_])/,
  /** `(#123)` at the end of a squash subject, or `Merge pull request #123`. */
  prNumber: /\(#(\d{1,7})\)\s*$|^Merge pull request #(\d{1,7})\b/,
  /** Subjects the key rule leaves alone: syncing a branch with the default branch, and the first commit. */
  keyExempt: [/^Merge (?:remote-tracking )?branch /, /^Initial commit$/i] as readonly RegExp[],
  /** Docs rule: code under these folders is "behaviour"; a test file, a Markdown file or a fixture is not. */
  behaviourRoots: ['apps/'] as readonly string[],
  nonBehaviour: [/\.(?:test|spec)\.[a-z0-9]+$/i, /(?:^|\/)(?:test|tests|__tests__|__mocks__|fixtures)\//, /\.(?:md|mdx|txt)$/i] as readonly RegExp[],
  /** A change counts as documented when it touches one of these (a docs file, a changelog fragment, or the changelog). */
  docsPrefixes: ['docs/', 'packages/protocol/changelog.d/'] as readonly string[],
  docsFiles: ['packages/protocol/src/changelog.ts', 'README.md', 'CLAUDE.md'] as readonly string[],
  /** A conventional-commit type that is not a behaviour change; such a commit never gets the docs finding. */
  docsExemptType: /^(?:[A-Z][A-Z0-9_]*-\d+[:\s]+)?(?:docs|test|ci|chore|style|build|revert)(?:\([^)]*\))?!?:/i,
  /** Default-branch candidates, in the order tried (the first that resolves is used). */
  branchCandidates: ['origin/main', 'origin/master', 'main', 'master', 'HEAD'] as readonly string[],
  copy: {
    title: 'Sync check',
    intro: 'Where git, your chats, the ticket tracker and the docs have drifted apart. Read-only: nothing here changes a commit, a pull request or a ticket.',
    run: 'Check now',
    again: 'Check again',
    running: 'Checking…',
    switchOff: 'Turn on Settings ▸ Data and about ▸ Labs ▸ Sync check to use this.',
    notRun: 'Not checked yet. It reads each project\'s git history of the last 14 days and your chats, and starts only when you ask.',
    clean: 'Nothing has drifted in the last 14 days.',
    checked: (projects: number, commits: number, chats: number): string => `Checked ${projects} project${projects === 1 ? '' : 's'}, ${commits} merged commit${commits === 1 ? '' : 's'} and ${chats} chat${chats === 1 ? '' : 's'}.`,
    checkedAt: (age: string): string => (age === 'now' ? 'Just now.' : `${age} ago.`),
    more: (n: number): string => `${n} more not shown`,
    openChat: 'Open chat',
    openPr: 'Open pull request',
    openCommit: 'Open commit',
    openTicket: 'Open ticket',
    failed: 'The check could not run. Nothing was changed.',
    rules: {
      'commit-no-key': { title: 'Merged without a ticket key', hint: 'The commit or pull request title names no ticket.' },
      'chat-no-pr': { title: 'Chat with changes, no pull request', hint: 'A chat with a ticket key changed files, and no pull request link appears in it.' },
      'merged-not-done': { title: 'Merged, not marked done', hint: 'The ticket is in merged work but Jira does not show it as Done.' },
      'docs-missing': { title: 'Code changed, no docs', hint: 'A heuristic: code under apps/ changed with no docs file or changelog line. It may be fine.' },
    } as const,
    detail: {
      chatNoPr: (key: string, files: number): string => `${key} · ${files} file${files === 1 ? '' : 's'} changed`,
      notDone: (key: string, status: string): string => `${key} is "${status}" in Jira`,
      docs: (files: number): string => `${files} code file${files === 1 ? '' : 's'} changed`,
    },
    notes: {
      jiraOff: 'Merged, not marked done: Jira is not connected, so this rule did not run. Settings ▸ Tools and memory adds it.',
      jiraFailed: (why: string): string => `Merged, not marked done: stopped early (${why}).`,
      skipped: (n: number): string => `${n} project${n === 1 ? ' was' : 's were'} not checked (no git history to read).`,
      partial: (n: number): string => `Only the first ${n} projects were checked.`,
    },
  },
} as const;

export type SyncRuleId = (typeof SYNC_CHECK.rules)[number];
