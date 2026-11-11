/** Ticket 1183: quiet lines when a pressed Allow is dropped. A press that the person undoes has no line. */
export const PRESSED_ALLOW = {
  replaced: 'The request changed, so this Allow was not sent.',
  gone: 'The request is gone, so this Allow was not sent.',
  stopped: 'The chat was stopped, so this Allow was not sent.',
  archived: 'The chat was archived, so this Allow was not sent.',
  disconnected: 'The connection dropped, so this Allow was not sent.',
  quitting: 'The app is closing, so this Allow was not sent.',
} as const;
