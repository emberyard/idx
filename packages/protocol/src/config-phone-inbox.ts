/**
 * Ticket 1899 (package C): the native iPhone app's words and numbers for the Inbox, New chat and finished results. Kept apart from
 * `config.ts` so the builders of the other phone packages do not edit the same lines. Browser-safe.
 */
export const PHONE_INBOX = {
  /** From this text size up, a row's title and quiet line may take a second line instead of being cut. */
  stackScale: 1.2,
  /** The most lines of a command an Inbox card draws; a longer one is read whole (Review) before it can be allowed. */
  commandLines: 6,
  /** At large text a high risk shows this many: Review has all of it, and the card with its answers fits the screen. */
  commandLinesLarge: 2,
  /** A card is taken as read (for "Allow all safe" and "still reading") only after it has been wholly on the screen this long. */
  seenAfterMs: 500,
  /** Lines of what the agent says it did, on a To review row. */
  reviewLines: 1,
  /** The one clock the working rows share. */
  tickMs: 1000,
  /** A connection that is being made says so only after this long, so a quick return shows nothing. */
  reconnectingAfterMs: 1500,
  /** How long Reply asks the chat to open with the keyboard up. */
  replyFocusMs: 1500,
  /** Lines of a finished answer on the Results list. */
  resultLines: 4,
  /** What an Inbox card with no request says it is, above its words. */
  label: { cutOff: 'Cut off', terminal: 'Terminal', checks: 'Checks failing' },
  state: {
    finished: 'Finished',
    failed: 'Failed',
    working: 'Working',
    draft: (text: string): string => `Draft: ${text}`,
  },
  inbox: {
    working: 'Working',
    finished: 'Finished',
    results: 'Finished results',
    nothingNeeds: 'Nothing needs you',
    emptyHint: 'Chats that are running, or finished in the last day, show here. Older chats are in Projects.',
  },
  newChat: {
    cancel: 'Cancel',
    offline: 'Your Mac is not reachable. You can write now; Start works when it is back.',
  },
  result: {
    seeChanges: 'See changes',
    reply: 'Reply',
    readAll: 'Read full answer',
    failed: 'This result did not load',
    retry: 'Try again',
  },
} as const;
