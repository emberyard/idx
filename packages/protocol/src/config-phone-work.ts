import { WORDS } from './config.js';
import { APPROVAL_CARD } from './config-approval-card.js';
import { WORK_COLUMN } from './config-work-column.js';

const W = WORK_COLUMN.copy;
const T = APPROVAL_CARD.copy.titles;

/**
 * ticket 1904: the iPhone app as a queue he empties: what needs him, results to judge, what runs. Words the Mac already has come from `WORK_COLUMN`, never typed again.
 */
export const PHONE_WORK = {
  rows: { review: 5, working: 5 },
  /** The list is built again at most this often (ms) while agents work; a new request shows at once. */
  rebuildMs: 250,
  /** News waits this long (ms) after his finger left the list, so a row never moves under a second tap; and never longer than this in all. */
  hold: { afterMs: 400, maxMs: 8_000 },
  /** How often the ages on resting rows are read again (ms). */
  ageMs: 30_000,
  /** A question's options are buttons on its row when there are no more than these, each this short; else the row says Answer. */
  choices: { max: 3, chars: 24 },
  /** Bar above the message box (pt). */
  barHeight: 44,
  /** "Send now" and "Stop and send" mean this moment: a message that could not leave within this time (ms) goes the ordinary way. */
  deliveryFreshMs: 60_000,
  /** Lines of one "Not done" sentence and of the question in the verdict card before a tap shows all of it. */
  verdictLines: 2,
  /** An answer up to this long (characters) is read whole in one look, under the card: its "Not done" and its question are not said again in the card. */
  verdictBriefChars: 600,
  copy: {
    title: 'Inbox',
    needs: W.needs, review: W.review, working: W.working, helpers: W.helpers, more: W.more, fewer: W.fewer, nothing: W.nothing, clearAll: W.clearAll,
    /** A result is Reviewed or Skip, in the words of the Mac, and a waiting chat passed over is Skip. "Later" is only the hide-until-it-replies act. */
    bar: { ...W.bar, good: WORDS.inbox.reviewedNext, goodLast: WORDS.inbox.markReviewed, later: WORDS.inbox.skip },
    pinned: 'Pinned',
    files: (n: number): string => (n === 1 ? '1 file' : `${n} files`),
    checksFailing: 'checks failing',
    changed: (n: number): string => `${n} changed`, notPushed: (n: number): string => `${n} not pushed`,
    allClear: WORDS.inbox.nothing,
    good: WORDS.inbox.markReviewed, cleared: W.clearedToast, undo: 'Undo',
    checkFailed: (n: number): string => (n === 1 ? '1 check failed' : `${n} checks failed`),
    newChatIn: (project: string): string => `New chat in ${project}`,
    newChat: 'New chat',
    speak: WORDS.newChat.speak,
    verdict: { title: 'This result', saw: (app: string): string => `${app} saw`, says: 'The agent says', notDone: 'Not done', asks: 'It asks', reply: 'Reply', files: 'See changes', showAll: 'Show all of it' },
    /** ticket 2024: Allow says what it lets happen, for a request that does one known thing. The key is the request's title; anything else stays "Allow". */
    allowWords: {
      [T.gitPush]: 'Allow push', [T.forcePush]: 'Allow force-push', [T.deploy]: 'Allow deploy', [T.publish]: 'Allow publish',
      [T.install]: 'Allow install', [T.gitCommit]: 'Allow commit', [T.tests]: 'Allow tests', [T.build]: 'Allow build', [T.send]: 'Allow sending',
      [T.discard]: 'Allow discard', [T.deleteFile]: 'Allow delete', [T.deleteFiles]: 'Allow delete', [T.deleteFolders]: 'Allow delete',
      [T.deleteBuild]: 'Allow delete', [T.deleteOutside]: 'Allow delete', [T.deleteProject]: 'Allow delete', [T.gitClean]: 'Allow delete', [T.deleteBranch]: 'Allow delete',
    } as Readonly<Record<string, string>>,
    steps: 'Steps so far', chat: 'This chat', allowAsk: (what: string): string => `Allow: ${what}`, answerAsk: (what: string): string => `Answer: ${what}`,
    answer: { /** The top of the Answer sheet. */ title: 'Answer', /** The question card's way out, which declines it. Not "Skip": on this phone that passes a chat over and sends nothing. */
      decline: WORDS.question.dontAnswer, of: (at: number, of: number): string => `${at} of ${of}`, openChat: 'Open chat', next: (chat: string): string => `Next: ${chat}`, done: 'Done', tryAgain: 'Try again', fix: 'Ask it to fix',
      /** What the sheet says once he has answered. It stays open; the next request opens only with a tap. */
      said: { allow: 'Allowed', always: 'Always allowed', deny: 'Denied', answer: 'Answer sent', skip: 'Declined', plan: 'Plan approved', keep: 'Keeps planning', again: 'Sent again', fix: 'Asked it to fix', carryOn: 'Carries on' },
      sending: 'Sending…',
      /** Review, over the command: steps next to each other that do the same. */
      steps: (n: number, does: string): string => `${n} steps: ${does}`,
      waits: 'Your Mac is away. The answer goes when it is back.',
      failed: { title: 'Not answered', body: 'The answer did not go through. Nothing was allowed or denied by it.', again: 'Show it again' },
      elsewhere: { title: 'Already answered', body: 'This request was answered somewhere else, or it is no longer needed. Nothing was sent from here.' },
      changed: { title: 'The request changed', body: 'It asks for something else than a moment ago. Nothing was sent.', show: 'Read it again' },
      nothing: { title: 'No request here', body: 'Nothing in this chat waits for an answer.' },
      readAll: 'Scroll to the end to allow it.',
      closeKeyboard: 'Close the keyboard to allow it.',
      /** Ticket 1947: the line under an approval or a plan: the words go with Deny (or Keep planning). */
      instead: 'Say what to do instead',
      cutOff: 'The app restarted while this chat was working.',
      noLast: 'The last message could not be read. Open the chat to send it again.',
    },
    start: {
      on: (mac: string): string => `Starting on ${mac}`, mac: 'your Mac', close: 'Close',
      failed: 'The new chat did not start. Your words are kept in New chat.',
    },
    limits: 'Limits',
    /** Ticket 2020: under a queued message. Only an agent that reads between steps may say "step". */
    queued: { afterStep: 'Sends after this step', afterReply: 'Sends after this reply' },
    send: { notTaken: 'That message is still in line on your Mac: this agent does not give it back.', hold: 'More ways to send', now: 'Send now', nowHelp: 'The agent reads it at once. A step that runs is not stopped.', stop: 'Stop and send', stopHelp: 'Stops what runs now, then the agent reads it.' },
    changes: { ask: 'Ask about this line', askMany: 'Ask about these lines', /** The word beside a file's box: what a tap does while it is off, and what is true once it is on. */ look: WORDS.inbox.markReviewed, looked: WORDS.inbox.reviewed, selected: (n: number): string => (n === 1 ? '1 line selected' : `${n} lines selected`), clear: 'Clear', hint: 'Tap a line to ask about it' },
  },
} as const;
