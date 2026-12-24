import { WORK_COLUMN } from './config-work-column.js';

const W = WORK_COLUMN.copy;

/**
 * ticket 1904: the iPhone app as a queue he empties: what needs him, results to judge, what runs. Words the Mac already has come from `WORK_COLUMN`, never typed again.
 */
export const PHONE_WORK = {
  rows: { needs: 4, review: 5, working: 5, earlier: 5 },
  /** Bar above the message box (pt). */
  barHeight: 44,
  /** "Send now" and "Stop and send" mean this moment: a message that could not leave within this time (ms) goes the ordinary way. */
  deliveryFreshMs: 60_000,
  /** Lines of one "Not done" sentence and of the question in the verdict card before a tap shows all of it. */
  verdictLines: 2,
  copy: {
    title: 'Work',
    needs: W.needs, review: W.review, working: W.working, helpers: W.helpers, more: W.more, fewer: W.fewer, nothing: W.nothing, clearAll: W.clearAll,
    bar: W.bar,
    earlier: 'Earlier', seeAll: 'See all', pinned: 'Pinned',
    allClear: 'Nothing needs you',
    allClearBody: 'New work and finished results show here.',
    good: 'Good', cleared: (n: number): string => (n === 1 ? '1 result marked as reviewed' : `${n} results marked as reviewed`), undo: 'Undo',
    checkFailed: (n: number): string => (n === 1 ? '1 check failed' : `${n} checks failed`),
    moreNeedYou: (n: number): string => (n === 1 ? '1 more needs you' : `${n} more need you`),
    newChatIn: (project: string): string => `New chat in ${project}`,
    newChat: 'New chat',
    speak: 'Speak a new chat',
    verdict: { title: 'This result', notDone: 'Not done', asks: 'It asks', reply: 'Reply', files: 'See changes', showAll: 'Show all of it' },
    steps: 'Steps so far', chat: 'This chat', allowAsk: (what: string): string => `Allow: ${what}`,
    answer: { of: (at: number, of: number): string => `${at} of ${of}`, openChat: 'Open chat', next: (chat: string): string => `Next: ${chat}`, done: 'Done', tryAgain: 'Try again', fix: 'Ask it to fix' },
    send: { notTaken: 'That message is still in line on your Mac: this agent does not give it back.', hold: 'More ways to send', now: 'Send now', nowHelp: 'The agent reads it at once. A step that runs is not stopped.', stop: 'Stop and send', stopHelp: 'Stops what runs now, then the agent reads it.' },
    changes: { ask: 'Ask about this line', askMany: 'Ask about these lines', looked: 'Looked at', selected: (n: number): string => (n === 1 ? '1 line selected' : `${n} lines selected`), clear: 'Clear', hint: 'Tap a line to ask about it' },
  },
} as const;
