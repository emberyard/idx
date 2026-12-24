/**
 * ticket 1887: the side question (ask about a chat without adding to it or stopping the agent). Claude chats only.
 *
 * How it is asked (SDK 0.3.348: `Query.askSideQuestion` is in `sdk.mjs` and sends `side_question`; it is not in `sdk.d.ts`. The behaviour below
 * was measured on 23 Dec 2026 against CLI 2.1.355 behind a local fake Messages API, never against the real service):
 *  - the CLI's own `side_question` control request (what `/btw` sends; SDK `Query.askSideQuestion`, not in the public types);
 *  - a chat with a running process is asked on it: same model, tools and system prompt, so the prompt cache is reused, it answers
 *    while a turn runs, and the transcript file is byte-for-byte the same after;
 *  - a stopped chat is asked on a throwaway fork (`resume` + `forkSession` + `persistSession: false`, hooks off, no prompt), closed
 *    right after: no new transcript file.
 * The answer arrives in one piece: the control request does not stream (only `control_request_progress` frames), so the card waits, then shows it.
 */
export const SIDE_QUESTION = {
  labId: 'chats.side-question',
  /** Typed in the message box: `/btw what is that file for?`. Alone, it opens the panel. */
  command: 'btw',
  /** One answer may take this long; then the request is cancelled. */
  timeoutMs: 120_000,
  /** The window waits this much longer than the host, so the host's own reason arrives first. */
  clientGraceMs: 5_000,
  maxQuestionChars: 8_000,
  maxAnswerChars: 100_000,
  /** Earlier question and answer pairs sent with a follow-up (the CLI's own terminal sends its newest 20). */
  maxHistory: 20,
  copy: {
    title: 'Side question',
    /** Said once on the card, quietly. */
    quiet: 'Not added to the chat. It uses the same account as this chat, like a message does.',
    placeholder: 'Ask about this chat',
    followUp: 'Ask a follow-up',
    box: 'Side question',
    ask: 'Ask',
    close: 'Close side question',
    closeTip: 'Close (Esc)',
    copy: 'Copy',
    copiedWhat: 'Answer',
    addToChat: 'Put in the chat',
    addToChatHint: 'Puts the question and answer in the message box. Nothing is sent.',
    answering: 'Answering\u2026',
    noAnswer: 'No answer came back.',
    cancelled: 'Stopped before an answer.',
    failed: (why: string): string => `Could not answer: ${why}`,
    timedOut: 'No answer in time.',
    off: 'Side questions are off. Turn them on in Settings, Chats, Beta features.',
    notStarted: 'Send a first message, then ask.',
    terminalView: 'Switch to Chat to ask.',
    notSupported: 'This Claude Code cannot answer side questions. Update it.',
    inTheBox: (question: string, answer: string): string => `Side question: ${question}\n\nAnswer: ${answer}\n`,
  },
} as const;
