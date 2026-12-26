import { LIMIT_VIEW } from './config-limits.js';

/**
 * Ticket 1899 (package B): the open chat of the iPhone app. Its numbers and words only.
 * Browser-safe: no node built-ins.
 */
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const PHONE_CHAT = {
  /** New text moves the thread only while the reader is this close to its end (points). Further up a button says there is more. */
  followPx: 120,
  /** An answer being written is drawn at most this often (ms). */
  streamPaintMs: 80,
  /** "Sending" shows under a bubble only when the send takes longer than this (ms). */
  sendingAfterMs: 400,
  /** The thread stays hidden until it stands at its end, never longer than this (ms). */
  landMaxMs: 400,
  /** The page slides in for about this long when the system does not say it has ended (ms). Nothing heavy is drawn before. */
  slideMaxMs: 700,
  /** The newest rows, drawn first so the chat opens at its end; the rest follow above them. */
  openRows: 12,
  /** For this long after the older rows joined above an opened result, its place is put back when the list lost it (ms). */
  joinMs: 1000,
  /** Lines of his request shown above a result; a longer one opens with a tap. */
  askLines: 6,
  /** With nothing to show yet: this many grey rows, after this long (ms). */
  skeleton: { afterMs: 150, rows: 3 },
  /** A page of older messages that brought nothing is not asked for again this soon (ms). */
  earlierAgainMs: 3000,
  /** "Stopping…" gives way to the real state after this long, when the agent did not stop (ms). */
  stoppingMaxMs: 10_000,
  /** A short note over the message box goes away by itself (ms). */
  noteMs: 3000,
  /** A picture in the thread keeps its shape inside this box (points); never lower than `minHeight`. */
  picture: { width: 280, maxHeight: 320, minHeight: 44 },
  /** The message box grows to this many lines (`choosingLines`: at large text while the other ways to send stand over them), and to this share of the screen's height.
   * On a screen lower than `waysFromHeight` points for each step of text size (an ordinary iPhone at the largest text) those ways are in a menu beside Send. */
  composer: { maxLines: 6, choosingLines: 2, maxShare: 0.3, waysFromHeight: 380 },
  /** Kinds of step named on one steps line before "and N more steps". */
  stepKinds: 3,
  /** The open chat asks the Mac for its held limit figures this often (ms). */
  limitReadMs: 60_000,
  /** A quiet line stays on one line of text up to this text size; larger text may wrap. */
  wrapFromScale: 1.3,
  /**
   * Ticket 2039: how much of the room between the header and the message box a waiting request may take before it gets smaller, and the points of
   * conversation it always leaves (at large text, past `wrapFromScale`, the command and its answer need more of it); the share a question takes before its options scroll; and the lines of a plan drawn when all of it does not fit.
   */
  request: { share: 0.6, leave: 200, largeShare: 0.9, largeLeave: 80, questionShare: 0.8, planLines: 4 },
  copy: {
    newBelow: 'New',
    toEnd: 'Go to the latest message',
    toNew: 'New messages below. Go to the latest',
    sending: 'Sending',
    waiting: 'Goes when your Mac is back',
    notSent: 'Not sent',
    retry: 'Retry',
    /** Over the two answers of "Send failing checks?": where the words go. */
    sendWords: (agent: string | undefined): string => `The words go to ${agent ?? 'the agent'} as your next message.`,
    edit: 'Edit',
    remove: 'Remove',
    /** Send again of a message whose pictures could not be read back from the Mac: nothing was sent. */
    picturesGone: 'Could not read the pictures of that message, so it was not sent. Try again, or add them to a new message.',
    stopping: 'Stopping…',
    loadFailed: 'Could not load this chat',
    tryAgain: 'Try again',
    linkFailed: 'Could not open this link',
    copyPath: 'Copy path',
    pathCopied: 'Path copied',
    copyFailed: 'Could not copy',
    seeChange: 'See change',
    /** Under the modes in "This chat". */
    bypassNote: 'Run without asking needs one confirm tap here.',
    editedFiles: (n: number): string => `edited ${n} ${n === 1 ? 'file' : 'files'}`,
    worked: (seconds: number): string => `Worked ${seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`}`,
    /** Steps with no word of their own. */
    otherSteps: (n: number): string => `Did ${plural(n, 'step')}`,
    /** Ticket 2000: under the chat's title, the Mac this chat runs on and its state. */
    mac: {
      online: (name: string): string => `${name} connected`,
      connecting: (name: string): string => `${name} connecting…`,
      offline: (name: string): string => `${name} not reachable`,
      unpaired: (name: string): string => `${name} removed this phone`,
    },
    /** Ticket 2000: the value of the "Changes" row in This chat. */
    changesValue: (files: number, add: number, del: number): string => `${plural(files, 'file')} · +${add} \u2212${del}`,
    /** Ticket 2000: the value of the "Checks that ran" row when there are several. */
    checkCount: (n: number): string => plural(n, 'check'),
    /** Ticket 2000: what a screen reader says after the limit figure at the top of a chat. */
    /** Ticket 2020: the header chip names its window: "Week 19% left". */
    limitChip: (window: string, figure: string, _reached?: boolean): string => LIMIT_VIEW.copy.named(window, figure),
    limitHint: 'Shows your limits',
    /** ticket 2038: "This chat": the row of actions (the full name is read out) and the limit's row. */
    sheet: { find: 'Find', pin: 'Pin', unpin: 'Unpin', rename: 'Rename', copy: 'Copy', later: 'Later', back: 'Show now', archive: 'Archive', restore: 'Restore', stop: 'Stop', planLimit: 'Plan limit' },
    andMoreSteps: (n: number): string => `and ${plural(n, 'more step', 'more steps')}`,
    failedSteps: (n: number): string => `${n} failed`,
    /** Ticket 2013: find in this chat (the chat's "..." menu). With nothing typed it lists your own messages. */
    find: {
      title: 'Find in chat',
      placeholder: 'Find in this chat',
      yours: 'Your messages, newest first',
      you: 'You',
      agent: 'Answer',
      none: 'Not found',
      noneYet: 'No messages yet',
      /** Older messages exist, or may exist, and were not searched. */
      olderNotLoaded: 'Older messages are not loaded, so they are not searched.',
      olderOnMac: 'Only what is saved on this iPhone is searched.',
      loadOlder: 'Load older messages',
    },
    /** Ticket 2013: the helpers and background tasks in "This chat". */
    helpers: {
      row: 'Helpers and tasks',
      running: (n: number): string => `${n} running`,
      finished: (n: number): string => plural(n, 'finished', 'finished'),
      needsYou: (n: number): string => plural(n, 'needs you', 'need you'),
      failed: (n: number): string => plural(n, 'failed', 'failed'),
      helper: 'Helper',
      command: 'Background task',
      chat: 'Helper chat',
      state: { running: 'Running', completed: 'Done', failed: 'Failed', stopped: 'Stopped', ended: 'Ended' },
      lastSeen: 'Running when last seen',
      /** Under the list: it is read from the chat's messages on this phone. */
      from: 'From the messages loaded on this iPhone.',
    },
    /** Ticket 2013: at the top of a saved copy read with the Mac away. */
    olderOnMac: 'Older messages are on your Mac',
    /** Ticket 2013: a chat with no saved copy, opened with the Mac away. */
    notSaved: 'This chat is not saved on this iPhone. It opens when your Mac is back.',
  },
} as const;
