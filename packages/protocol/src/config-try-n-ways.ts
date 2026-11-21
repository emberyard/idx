/**
 * One task goes to several agents (2 to 6). Each row picks an agent.
 * When the project can be copied, each agent gets its own copy outside the person's folder.
 * Otherwise each agent answers on its own and nothing is changed.
 * The person keeps the answer they like. Older tries are removed on their own.
 * One file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

export const TRY_N_WAYS = {
  labId: 'chats.try-n-ways',
  runs: { min: 2, max: 6, default: 3 },
  /** How many lanes may work at once, and how many may wait behind them, across every try. */
  caps: { lanesAtOnce: 4, queueMax: 8 },
  /** Automatic removal: the newest this many tries stay. Older ones lose their copies and branches. */
  cleanup: { keepRuns: 12 },
  /** The open compare view asks the host again this often (ms). */
  refreshMs: 4_000,
  /** How many of a lane chat's newest messages are looked at for its last answer. */
  answerScan: 60,
  /** Longest task text taken (characters). */
  maxTaskChars: 20_000,
  /** A run's chat title is the task, cut to this many characters. */
  titleTaskChars: 48,
  /** Copy name of lane n (1-based): `idx/try-<run id start>-<n>`. */
  branch: { prefix: 'idx/try-', idChars: 6 },
  /** Copies live under the data folder, never in the person's project: `<data>/try-n-ways/<run id>/lane-<n>`. */
  folder: 'try-n-ways',
  /** A dev server for lane n gets `basePort + n - 1` (told to the agent in its first message; nothing is started). */
  port: { base: 4100, max: 65_000 },
  git: { timeoutMs: 60_000, maxBufferBytes: 8 * 1024 * 1024 },
  /** Per-run set-up and check commands run through the shell in that lane's copy, one at a time, capped. */
  command: { timeoutMs: 600_000, tailChars: 1_500, maxChars: 500 },
  /** Saved before a copy is removed (nothing in it is ever lost). */
  wipMessage: 'Saved before this copy was removed',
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
    menu: 'Try several ways…',
    action: 'Try several ways',
    box: 'Try several ways',
    title: 'Try several ways',
    intro: 'Send this to several agents and keep the answer you like best.',
    taskLabel: 'Task',
    taskPlaceholder: 'What should they try?',
    copiesLine: 'Each agent works in its own copy of the project. Your files are not touched.',
    answersLine: 'Each agent answers on its own. Nothing is changed.',
    agents: 'Agents',
    addAnother: '+ Add another',
    removeRun: 'Remove',
    options: 'Options',
    setupLabel: 'Set-up command',
    setupHint: 'Optional. Runs once before each agent starts.',
    checkLabel: 'Check command',
    checkHint: 'Optional. Runs when you check a run.',
    usage: (n: number) => `Uses about ${n}× the usage of one run.`,
    cancel: 'Cancel',
    startFailed: 'The runs could not be started. Nothing was changed.',
    modeCode: 'Each agent works in its own copy of the project.',
    modeResearch: 'Each agent answers on its own.',
    modeCodeHint: 'Each agent works in its own copy of the project. Your files are not touched.',
    modeResearchHint: 'Each agent answers on its own. Nothing is changed.',
    runsLabel: 'Runs',
    runLabel: (n: number) => `Run ${n}`,
    installLabel: 'Set-up command',
    testLabel: 'Check command',
    start: (n: number) => `Start ${n} runs`,
    noGit: 'Each agent answers on its own. Nothing is changed.',
    needsCommit: 'Each agent answers on its own. Nothing is changed.',
    estimate: (n: number) => `Uses about ${n}× the usage of one run.`,
    list: 'Runs',
    none: 'No runs yet.',
    back: 'Back',
    open: 'Compare',
    base: (sha: string) => sha,
    keep: 'Keep this one',
    kept: 'Kept',
    ways: (n: number) => (n === 1 ? '1 way' : `${n} ways`),
    keptFrom: (name: string) => `Kept from ${name}`,
    answersOnly: 'Answer only. Do not change any files.',
    writeRefused: 'this run only answers; it did not change files',
    /** Quiet decision line when this run answers a command itself: a safe read is allowed, a write is refused. */
    answersOnlyRule: 'an answers-only run',
    removeTry: 'Remove this try',
    pick: 'Pick this one',
    pickNote: 'These changes are in your folder. The other copies were removed.',
    stopLane: 'Stop',
    noteLabel: 'Note to every run',
    notePlaceholder: 'Say this to all of them',
    noteSend: 'Send to all',
    noteEmpty: 'Write the note first.',
    queued: 'Queued',
    capFull: (live: number, waiting: number) => `Too many are already going (${live} at once, ${waiting} waiting). Stop one, or wait.`,
    keepRun: 'Keep this try',
    archived: 'Archived',
    cleanUp: 'Remove old copies',
    cleaned: (copies: number, _branches: number) => `Removed ${copies} ${copies === 1 ? 'copy' : 'copies'}.`,
    nothingToClean: 'Nothing to remove.',
    preview: 'Preview',
    previewHint: (cmd: string, port: number) => `${cmd} on port ${port}`,
    diffSize: (add: number, del: number) => `+${add} −${del}`,
    stopFirst: 'Stop the runs that are still working, then try again.',
    cannotSteer: 'This run has finished or was removed.',
    bringUnavailable: 'Bringing the changes in is not available.',
    winnerGone: 'This run has no copy to bring in.',
    ageNote: (_n: number) => 'Older copies are removed on their own.',
    modelLabel: 'Model',
    modelDefault: 'Auto',
    discard: 'Discard copy',
    discarded: 'Copy removed',
    discardOthers: 'Discard the others',
    runTests: 'Run tests',
    testsPassed: 'Tests passed',
    testsFailed: 'Tests failed',
    testsNone: 'Tests not run',
    testsRunning: 'Running tests…',
    working: 'Working',
    done: 'Done',
    stopped: 'Stopped',
    error: 'Failed',
    open_chat: 'Open chat',
    filesChanged: (files: number, add: number, del: number) => `${files} file${files === 1 ? '' : 's'}, +${add} -${del}`,
    noChanges: 'No changes',
    branchLine: (b: string) => b,
    portLine: (p: number) => `Port ${p}`,
    portAsk: (p: number) => `If you start a dev server, use port ${p} (other agents are using nearby ports).`,
    installFailed: 'The set-up command failed in this copy. The agent still ran.',
    keepNote: 'The other runs were archived. Their chats stay in Archive; use Discard copy on each to free its folder.',
    discardNote: 'Unsaved work in the copy was saved first.',
    cannotDiscardWorking: 'Stop this run first.',
    cannotDiscardKept: 'The kept run is yours to continue; remove it from the terminal when you are done.',
    labOff: 'This is not available.',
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
