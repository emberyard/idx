/**
 * ticket 1877: words and sizes of the calmer main screen (Labs ▸ Calmer screen, ships On): one card for a chat's facts, one line per
 * finished turn, titles-first sidebar, a small message box. With the switch Off the screen is as it was.
 */
import { PRODUCT_NAME } from './config.js';

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const CALM_SCREEN = {
  /** The Labs row (config.ts LABS, which imports nothing; a test keeps them equal). */
  labId: 'ui.calm-screen',
  /** A later passing run of one of these clears an earlier failed one it covers; `test` counts after a package manager. */
  testRunners: ['vitest', 'jest', 'pytest'],
  packageManagers: ['pnpm', 'npm', 'yarn'],
  /** The days after it is first seen during which Settings ▸ Chats and ⌘K offer the old screen in one click. */
  wayBackDays: 7,
  /** ticket 1917: what counts as a finished turn's answer, so a report is never folded away behind a last step and a short line. */
  answer: {
    /** A tool that only keeps the agent's own books: words before it are still the answer. */
    bookkeepingTools: ['TodoWrite', 'write_todos', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'SendUserFile'] as readonly string[],
    /** A write to the agent's own memory folder is bookkeeping too. */
    memoryPath: /\/\.claude\/(projects\/[^/]+\/)?memory\//,
    /** Characters: closing words this short do not replace a report at least this long. */
    closingMaxChars: 240,
    reportMinChars: 600,
  },
  card: {
    /** px: the card, and the chat column width from which it stands beside the chat (narrower: one line). */
    width: 280,
    besideFrom: 1000,
    /** px: the card's margin to the window's edge, and the least space between it and the reading column. */
    gap: 12,
    /** Helpers and jobs listed before "N more". */
    maxRows: 4,
    /** The longest the rows that read the whole chat wait for a quiet moment after the chat opens. */
    settleMs: 500,
    /** ticket 1903: sentences of the last answer that say something was not done, before "N more". */
    maxNotDone: 2,
    /** ticket 1899: reports and pictures the chat made, listed before "N more". */
    maxMade: 3,
  },
  copy: {
    card: 'At a glance',
    hide: 'Hide the summary card',
    show: 'Show the summary card',
    where: 'This Mac',
    changedFiles: (n: number): string => count(n, 'file changed', 'files changed'),
    noChanges: 'No changes',
    /** ticket 1903: the last answer in one look: its checks, its files and what it says is not done. */
    /** On the card the branch stands on the row above. */
    committed: (sha: string): string => `Committed ${sha}`,
    lastAnswer: 'Last answer',
    checkOk: (name: string): string => `${name} passed`,
    checkFailed: (name: string): string => `${name} failed`,
    notDone: 'Not done',
    /** ticket 1918: a check that ran and proves nothing now, and a change nothing checked. */
    noCheck: 'No check ran',
    /** ticket 1918: the block over the last finished answer (what the app saw, then what the agent says) and the walk's fix button. */
    saw: `${PRODUCT_NAME} saw`,
    agentSays: 'The agent says',
    itAsks: 'It asks',
    passed: 'passed',
    failed: 'failed',
    checksPassed: 'Checks passed',
    checksUnfinished: 'Checks not finished',
    checksUnknown: 'Check result not known',
    noCheckLine: 'No tests, types or build were run',
    filesChanged: (n: number): string => count(n, 'file changed', 'files changed'),
    fixFailed: 'Put the error in the box',
    fixFailedText: (names: string): string => `${names} failed in your last run. Fix the cause, then run it again.`,
    fixStale: 'Ask it to run them again',
    fixStaleText: (names: string): string => `Files changed after the last run of: ${names}. Run it again.`,
    fixHelp: 'Writes it in the box. Nothing is sent.',
    editedAfter: 'Edited after checks',
    checkUnproven: (name: string, state: 'unfinished' | 'unknown' | 'stale'): string => (state === 'unfinished' ? `${name} not finished` : state === 'unknown' ? `${name}: result not known` : `${name}: edited after checks`),
    fewer: 'Show fewer',
    moreNotDone: (n: number): string => `${n} more`,
    answerFiles: (n: number): string => count(n, 'file', 'files'),
    changes: 'Changes',
    openChanges: 'Open changes',
    running: 'Running',
    helpers: (n: number): string => count(n, 'helper', 'helpers'),
    jobs: (n: number): string => count(n, 'job', 'jobs'),
    moreRunning: (n: number): string => `${n} more`,
    moreMade: (n: number): string => `${n} more`,
    moreMadeLabel: (n: number): string => `Show ${n} more ${n === 1 ? 'file' : 'files'} in Details`,
    worked: 'Worked',
    context: 'Context',
    plan: 'Plan',
    week: 'Week',
    /** The plan and week lines say the used share, which is what their bar draws; the hover keeps what is left and the reset. */
    used: (n: number): string => `${n}% used`,
    startFresh: 'Start fresh with notes',
    stop: (name: string): string => `Stop ${name}`,
    stopAsk: (name: string): string => `Stop ${name}?`,
    copyBranch: 'Copy branch name',
  },
  wayBack: {
    title: 'Calmer screen is on',
    body: 'A finished reply is one line and the answer, a card beside the chat holds its branch, changes and limits, the sidebar shows titles first and the message box has about five items. Nothing was removed.',
    button: 'Use the old screen',
    done: 'The old screen is back. Settings > Chats > Beta features > Calmer screen switches this on again.',
    palette: 'Use the old screen (Calmer screen off)',
  },
} as const;
