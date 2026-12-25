/**
 * ticket 1903: the left column leads with work, not chats: what waits on you, the finished results you have not looked at, and what runs now.
 * A bar above the message box walks the results ("2 of 7", Good, next). Off (Labs ▸ Work column) brings the one "N chats need you" line back.
 */

import { WORDS } from './config.js';
export const WORK_COLUMN = {
  /** Rows shown per group before "N more". */
  rows: { needs: 4, review: 5, working: 5 },
  /** Resting the pointer on a row opens a look at it beside the column. */
  peek: { openMs: 350, switchMs: 60, closeMs: 260, lines: 6 },
  /** Rows wait while the pointer moves over the column (until it rests this long), then slide; the rows a window starts with do not move. */
  settle: { restMs: 900, afterStartMs: 1500, fadeMs: 180 },
  copy: {
    needs: WORDS.inbox.needs,
    review: WORDS.inbox.review,
    working: WORDS.inbox.working,
    more: (n: number): string => `${n} more`,
    fewer: 'Show fewer',
    helpers: (n: number): string => (n === 1 ? '1 helper' : `${n} helpers`),
    finished: 'Finished',
    openReview: (title: string): string => `Review ${title}`,
    nothing: 'Nothing to review',
    carryingOn: 'Carries on by itself in a moment',
    dismiss: 'Put this failure aside',
    /** ticket 1923: what stopped quietly, said under Needs you with its next steps. */
    stall: {
      silent: (age: string): string => `Silent ${age}`,
      unsent: 'Not sent',
      checkOn: 'Check on it',
      /** What "Check on it" sends into the chat. */
      checkMessage: 'Are you still working on this? Say where you are, then carry on.',
      wait: 'Wait',
      waitHint: 'Not said again for 30 minutes',
      stop: 'Stop',
      send: 'Send',
      edit: 'Edit',
      discard: 'Discard',
      failed: "Couldn't do that",
    },
    clearedToast: WORDS.inbox.markedReviewed,
    undo: 'Undo',
    walk: 'Go through',
    walkHelp: 'Open the results one after another',
    toReviewLabel: (n: number): string => (n === 1 ? 'To review, 1 result' : `To review, ${n} results`),
    clearAll: WORDS.inbox.markAllReviewed,
    peek: {
      label: (title: string): string => `A look at ${title}`,
      good: 'Done',
      goodHelp: 'Reviewed: it leaves the list.',
      open: 'Open',
      loading: 'Reading the answer\u2026',
      noAnswer: 'It ended without a written answer.',
      asks: 'It asks',
      stopped: 'It stopped with an error.',
      putAside: 'Put aside',
      doing: 'Doing now',
      asked: 'You asked',
      lastSaid: 'Last said',
      steps: (n: number): string => (n === 1 ? '1 step' : `${n} steps`),
      expected: (label: string): string => `expected ${label}`,
      replyReview: 'Ask for a change',
      replyWorking: 'Add a message; it is read at the next step',
      replyFailed: 'Say what to do instead',
      send: 'Send',
      sent: (title: string): string => `Sent to ${title}`,
      notSent: 'Not sent. Your words are still in the box.',
    },
    bar: {
      label: 'Review finished results',
      at: (at: number, of: number): string => `${at} of ${of}`,
      toReview: 'to review',
      last: 'Last one to review',
      good: 'Done',
      goodLast: 'Done',
      goodHelp: 'Reviewed. Open the next finished result.',
      goodLastHelp: 'Reviewed. Nothing else is waiting for a look.',
      later: 'Skip',
      laterHelp: 'Keep it in To review and open the next one.',
      next: 'Next',
      nextHelp: 'Open the next finished result.',
      sendNext: 'Send, next',
      sendNextHelp: 'Send what is in the box and open the next one.',
      send: 'Send',
      sendHelp: 'Send what is in the box.',
    },
    /** ticket 1960: the one line on a To review row when something is wrong, asked or still going. */
    row: {
      asks: (question: string): string => `Asks: ${question}`,
      failed: (n: number): string => (n === 1 ? '1 check failed' : `${n} checks failed`),
      notDone: (n: number): string => `${n} not done`,
      running: (n: number): string => `${n} still running`,
      draft: 'Draft not sent',
    },
  },
} as const;
