/**
 * ticket 1877, 1944: words and sizes of the main screen: one line per finished turn, one result block, one live line, titles-first sidebar.
 */

import { WORDS } from './config.js';

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const CALM_SCREEN = {
  /** A later passing run of one of these clears an earlier failed one it covers; `test` counts after a package manager. */
  testRunners: ['vitest', 'jest', 'pytest'],
  packageManagers: ['pnpm', 'npm', 'yarn'],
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
  /** ticket 1903: sentences of the last answer that say something was not done, before "N more". */
  maxNotDone: 2,
  /** px: the least room beside the message box for a toast to stand there. */
  toastBesideMinPx: 280,
  /** ticket 2047: a command that began this close to the turn has the turn's own clock: it is not said twice. */
  sameStartMs: 10_000,
  /** ticket 2047: once a command has run this long the head says "Working" and names it beside, so quick ones do not make the words jump. */
  commandRowAfterMs: 3_000,
  made: {
    /** ticket 1899: reports and pictures the chat made, listed in the result block before "N more". */
    max: 3,
  },
  copy: {
    lastAnswer: 'Last answer',
    checkOk: (name: string): string => `${name} passed`,
    checkFailed: (name: string): string => `${name} failed`,
    /** ticket 2047: "Tests failed: 1 of 412, keeps the old key". Each part only where the run itself said it. */
    checkFailedWith: (name: string, x: { failed: number | null; of: number | null; first: string | null; more: boolean }): string => {
      const n = x.failed === null ? '' : x.of === null ? String(x.failed) : `${x.failed} of ${x.of}`;
      return `${name} failed: ${[n, x.first === null ? '' : x.more ? `first: ${x.first}` : x.first].filter(Boolean).join(', ')}`;
    },
    notDone: 'Not done',
    /** ticket 1918: a check that ran and proves nothing now, and a change nothing checked. */
    noCheck: 'No check ran',
    /** ticket 1918: the one result block under a finished answer. */
    filesChanged: (n: number): string => count(n, 'file changed', 'files changed'),
    seeChanges: 'See changes',
    showChanges: 'Show the files',
    undo: 'Undo this turn',
    askToFix: WORDS.result.askToFix,
    askToFixHelp: WORDS.result.askToFixHelp,
    fixText: (names: string): string => `${names} failed in your last run. Fix the cause, then run it again.`,
    editedAfter: 'Edited after checks',
    checkUnproven: (name: string, state: 'unfinished' | 'unknown' | 'stale'): string => (state === 'unfinished' ? `${name} not finished` : state === 'unknown' ? `${name}: result not known` : `${name}: edited after checks`),
    fewer: 'Show fewer',
    moreNotDone: (n: number): string => `${n} more`,
    answerFiles: (n: number): string => count(n, 'file', 'files'),
    moreMade: (n: number): string => `${n} more`,
    moreMadeLabel: (n: number): string => `Show ${n} more ${n === 1 ? 'file' : 'files'} in Details`,
    timeAndCost: 'Time and cost',
    startFresh: 'Start fresh with notes',
    /** ticket 2067: the name of the one line that opens the Work list (it begins with the words on the line). */
    openList: (words: string): string => `${words}. Open the list in Details`,
    /** The live line's words for what is alive behind a chat. */
    alive: (helpers: number, tasks: number): string => [helpers > 0 ? count(helpers, 'helper working', 'helpers working') : '', tasks > 0 ? count(tasks, 'background task', 'background tasks') : ''].filter(Boolean).join(' \u00b7 '),
  },
  /** ticket 1949: the one slot above the message box. A line is what a notice says while another one stands there. */
  slot: {
    show: 'Show',
    showLabel: (line: string): string => `Show: ${line}`,
    many: (line: string, n: number): string => `${line} \u00b7 ${n}`,
    side: 'Side question',
    rewind: 'Rewind',
    shell: 'Command mode',
    context: 'Context summary',
    question: 'Question waiting',
    approval: 'Approval waiting',
    plan: 'Plan waiting',
    form: 'Form waiting',
    worker: 'A Worker is asking',
    risk: 'High risk request in another chat',
    files: 'Question about a file change',
    helper: 'A helper needs you',
    useAccount: (name: string): string => `Use ${name}`,
    start: 'This chat did not start',
    setup: 'Setup needed',
    agentOff: 'Agent not available',
    handoff: 'Chat is open in terminal',
    spend: 'Spend limit passed',
    limit: 'Plan limit reached',
    next: 'Another chat needs you',
    review: 'Results to review',
    reviewRequest: 'Review',
    updates: 'Team updates',
  },
} as const;
