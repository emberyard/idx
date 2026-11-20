/**
 * The notes a person reads in What's new, written by hand for a version, kept apart from the changelog.
 * The changelog (changelog.ts and changelog.d) is the engineering record and also feeds the release notes and the update pill.
 * A version listed here shows its summary and lines in What's new instead of the changelog's lines. A version with no row here
 * falls back to the changelog lines that pass the plain-words filter. The release PR adds the row for its version.
 * Plain words, short, no ticket numbers, file names, sizes or checks.
 */
export interface UserNote {
  /** The one line that heads the version. */
  readonly summary: string;
  /** Up to a few more things worth knowing, one short line each. */
  readonly lines?: readonly string[];
}

export const USER_NOTES: Readonly<Record<string, UserNote>> = {
  '0.1.85': {
    summary: 'The sidebar, the chat, the model menu and Settings look cleaner and match each other.',
    lines: ['The message box is taller and rounder, with the model and permission under it.', 'Appearance shows a small preview of each theme.'],
  },
  '0.1.84': {
    summary: 'Run without asking is a quiet chip, agent marks are in colour, and shortcut hints take one line.',
    lines: ['Activity has one calendar for picking a range.', 'The usage popover shows one line per account.'],
  },
};

export const userNoteFor = (version: string): UserNote | undefined => USER_NOTES[version];

/** Words that never belong in a note a person reads: ticket keys, ISO dates, engineering terms. */
export const USER_NOTE_BANNED = /\b[A-Z]{2,}-\d+\b|\d{4}-\d{2}-\d{2}|\bharness\b|\blive (check|batch)\b|display check|relay socket|\bpx\b/i;
