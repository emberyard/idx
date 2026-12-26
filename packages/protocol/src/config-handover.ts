/**
 * Words for continuing a chat in another agent: resuming that agent's own earlier session,
 * and saying plainly what was and was not sent. The divider label itself lives with the chat surface.
 */

export const HANDOVER = {
  /** How many earlier chats a hand-over reads, besides the one being left. */
  hops: 8,
  /** Messages read from each chat (newest page). */
  messages: 600,
  picturesMax: 20,
  filesMax: 12,
  /**
   * These agents do not receive picture pixels. Codex depends on the model's own list, which is not known here,
   * so a picture is named and not sent.
   */
  noPictures: ['dsh', 'codex', 'shell'] as const,
  /** These agents have no provider session to resume. */
  noResume: ['dsh', 'shell'] as const,
  copy: {
    resumed: 'Continuing the earlier conversation with this agent. Only what was said since then is quoted below.',
    fresh: 'The earlier conversation could not be resumed, so this starts a new one. The conversation so far is quoted below.',
    startFailed: 'The earlier conversation could not be resumed, and a new one could not be started.',
    noRestart: (chat: string) => `Continued in “${chat}”. This chat will not restart by itself at the reset.`,
    pictureSent: (name: string) => `Picture attached with this message: ${name}.`,
    pictureGone: (name: string) => `A picture named ${name} is no longer on this Mac, so it was not sent.`,
    fileSent: (name: string) => `File attached with this message: ${name}.`,
    given: {
      resumed: 'Continued the earlier conversation. Only what was said since then was sent.',
      fresh: 'The earlier conversation could not be resumed, so this starts a new one. The conversation so far was sent.',
      exchanges: (n: number) => `${n} ${n === 1 ? 'exchange was' : 'exchanges were'} sent word for word.`,
      listed: (n: number) => `${n} earlier ${n === 1 ? 'exchange was' : 'exchanges were'} listed by their first words, not quoted.`,
      asked: (text: string) => `You asked: ${text}`,
      replied: (text: string) => `The reply: ${text}`,
      pictureSent: (name: string) => `Picture ${name} was sent.`,
      pictureNot: (name: string) => `Picture ${name} was not sent.`,
      pictureNamed: 'A picture was named and was not sent.',
      fileSent: (name: string) => `File ${name} was sent with the message.`,
      fileNot: (name: string) => `File ${name} was not sent.`,
    },
  },
} as const;
