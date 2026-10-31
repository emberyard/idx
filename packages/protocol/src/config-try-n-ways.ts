/**
 * IDX-597: "Try it N ways". The same task goes to N agents (2 to 4; any CLI, model and account mix) and the answers are compared side
 * by side. Code mode gives each run its own git worktree on one fixed base commit (the person's folder is never touched); research mode
 * gives each run no worktree and compares the answers only. Keep one / discard the others is always the person's click: discard removes
 * a worktree after saving what is in it to its branch, the branch stays. Behind the Labs switch `chats.try-n-ways` (ships Off).
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

export const TRY_N_WAYS = {
  labId: 'chats.try-n-ways',
  runs: { min: 2, max: 4, default: 3 },
  /** The open compare view asks the host again this often (ms). */
  refreshMs: 4_000,
  /** How many of a lane chat's newest messages are looked at for its last answer. */
  answerScan: 60,
  /** Longest task text taken (characters). */
  maxTaskChars: 20_000,
  /** The title of a run's chat is `<prefix> n/N: <task start>`. */
  titleTaskChars: 48,
  /** Branch of lane n (1-based): `idx/try-<run id start>-<n>`. */
  branch: { prefix: 'idx/try-', idChars: 6 },
  /** Worktrees live under the data folder, never in the person's project: `<data>/try-n-ways/<run id>/lane-<n>`. */
  folder: 'try-n-ways',
  /** A dev server for lane n gets `basePort + n - 1` (told to the agent in its first message; nothing is started). */
  port: { base: 4100, max: 65_000 },
  git: { timeoutMs: 60_000, maxBufferBytes: 8 * 1024 * 1024 },
  /** Per-run install and test commands run through the shell in that lane's worktree, one at a time, capped. */
  command: { timeoutMs: 600_000, tailChars: 1_500, maxChars: 500 },
  /** The wip commit saved before a worktree is removed (nothing in it is ever lost). */
  wipMessage: 'IDX try it N ways: work saved before the copy was removed',
  gitIdentity: ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'] as readonly string[],
  /** Risk notes by rules only (no model): a path that matches, a size over a limit. */
  risk: {
    bigDiffLines: 800,
    manyFiles: 25,
    lockfiles: ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock', 'poetry.lock', 'Gemfile.lock', 'go.sum', 'bun.lockb'] as readonly string[],
    manifests: ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'Gemfile', 'requirements.txt'] as readonly string[],
    ciPrefixes: ['.github/', '.gitlab-ci', '.circleci/', 'Dockerfile', 'docker-compose'] as readonly string[],
    secretNames: ['.env', '.npmrc', '.pypirc', 'id_rsa', 'credentials'] as readonly string[],
  },
  copy: {
    action: 'Try it N ways…',
    title: 'Try it N ways',
    intro: 'Send one task to several agents and keep the answer you like best. Nothing is chosen for you.',
    taskLabel: 'Task',
    taskPlaceholder: 'What should every agent do?',
    modeCode: 'Code (one copy of the project per run)',
    modeResearch: 'Research (answers only, no copy)',
    modeCodeHint: 'Each run works in its own git worktree on the same starting commit. Your project folder is not touched.',
    modeResearchHint: 'No copy is made. Runs start in plan mode and you compare their answers.',
    runsLabel: 'Runs',
    runLabel: (n: number) => `Run ${n}`,
    installLabel: 'Install command (optional, runs once per copy)',
    testLabel: 'Test command (optional)',
    start: 'Start',
    noGit: 'Code mode needs a git project. Use Research, or run git init in the folder first.',
    needsCommit: 'This git project has no commits yet, so there is nothing to copy.',
    estimate: (n: number) => `${n} runs use about ${n} times the quota of one.`,
    list: 'Earlier runs',
    none: 'No runs yet.',
    back: 'Back',
    open: 'Compare',
    refresh: 'Refresh',
    base: (sha: string) => `Starting commit ${sha}`,
    keep: 'Keep this one',
    kept: 'Kept',
    discard: 'Discard copy',
    discarded: 'Copy removed, branch kept',
    discardOthers: 'Discard the others',
    runTests: 'Run tests',
    testsPassed: 'Tests passed',
    testsFailed: 'Tests failed',
    testsNone: 'Tests not run',
    testsRunning: 'Running tests…',
    noAnswer: 'No answer yet.',
    notReported: 'Not reported',
    working: 'Working',
    done: 'Done',
    stopped: 'Stopped',
    error: 'Failed',
    waiting: 'Waiting on you',
    open_chat: 'Open chat',
    filesChanged: (files: number, add: number, del: number) => `${files} file${files === 1 ? '' : 's'}, +${add} -${del}`,
    noChanges: 'No changes',
    branchLine: (b: string) => `Branch ${b}`,
    portLine: (p: number) => `Port ${p}`,
    portAsk: (p: number) => `If you start a dev server, use port ${p} (other agents are using nearby ports).`,
    installFailed: 'The install command failed in this copy. The agent still ran.',
    keepNote: 'The other runs were put away. Their chats stay in Archive; use Discard copy on each to free its folder.',
    discardNote: 'Unsaved work in the copy was saved to its branch first.',
    cannotDiscardWorking: 'Stop this run first.',
    cannotDiscardKept: 'The kept run is yours to continue; remove it from the terminal when you are done.',
    disagree: 'Where they differ',
    agree: 'Where they agree',
    agreeNone: 'Nothing shared yet.',
    labOff: 'Turn on Settings ▸ Labs ▸ Try it N ways first.',
  },
  risk_copy: {
    lockfile: (f: string) => `Changes a lockfile (${f})`,
    manifest: (f: string) => `Changes dependencies or build settings (${f})`,
    ci: (f: string) => `Changes build or deploy setup (${f})`,
    secret: (f: string) => `Touches a file that may hold secrets (${f})`,
    deleted: (n: number) => `Deletes ${n} file${n === 1 ? '' : 's'}`,
    big: (n: number) => `Large change (${n} lines)`,
    many: (n: number) => `Touches ${n} files`,
    none: 'Nothing unusual found',
  },
  /** Agreement between answers is plain word overlap (no model): a sentence counts as shared when most of its words are in the other answers. */
  agreement: { sharedRatio: 0.6, minWords: 4, maxSentences: 8, maxSentenceChars: 220 },
} as const;

export type TryMode = 'code' | 'research';
export type LaneStatus = 'working' | 'needs_you' | 'done' | 'error' | 'idle';
export type TestState = 'none' | 'running' | 'passed' | 'failed';
