/**
 * IDX-727 Home, replaced by the Inbox in IDX-1163 (wave 2): one page that shows every chat that needs you, every chat that is working and
 * what finished today. It reads data the window already holds plus two host calls (`session.messages` limit 1 for a waiting chat whose
 * request is not loaded, `session.results` for Done today). No model, no Jira call. The view id stays `home`.
 * One file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

import { WORDS } from './config.js';

const DAY = 86_400_000;

export const HOME_PAGE = {
  /** Working shows this many rows; "Show n more" adds the rest. */
  workingShown: 12,
  /** Fetches of a waiting chat's pending request in flight at once. */
  requestFetchMax: 4,
  /** `session.results` is asked again this long after a chat leaves Working (debounce). */
  resultsDebounceMs: 1_000,
  /** My tickets: chats that name a ticket, active in this window of time. */
  ticketWindowMs: 30 * DAY,
  /** Unsaved work / My tickets: at most this many rows each; the rest are counted. */
  foldRowsMax: 12,
  /** A Working row says "No output 6m" (in ink, never amber) once output has been silent this long; before that it says nothing. */
  quietAfterMs: 30_000,
  /** An answered Needs you row keeps its height and says what happened for this long (and while the pointer is in its column). */
  answeredLingerMs: 3_000,
  /** An answered row leaves at the latest after this, pointer in the column or not. */
  answeredSettleMs: 6_000,
  /** An answered row fades for this long (the motion token `exit`, 120) before its place is closed up. */
  answeredLeaveMs: 120,
  /** An answer click older than this no longer explains a row that left (an Undo, a slip). */
  answeredFreshMs: 60_000,
  /** A working chat's live step is rebuilt at most this often (ms), . */
  liveStepKeepMs: 3_000,
  /** IDX-2035: the list beside the reader, the least the reader needs (CSS px); a page narrower than both shows the list alone and a row opens its chat. */
  listPx: 600,
  listMinPx: 440,
  readerMinPx: 440,
  /** IDX-2035: a command up to this long stands whole on its row, with Allow; a longer one is answered on its card. */
  rowCommandChars: 240,
  /** IDX-2035: the page's keys for the picked request, shown on its card in the reader. */
  cardKeys: { allow: 'a', deny: 'd' },
  /** Longest reason / summary line (characters) kept for a row. */
  summaryChars: 180,
  copy: {
    title: 'Inbox',
    navLabel: 'Inbox',
    paletteCommand: 'Inbox',
    countsNothing: 'Nothing needs you',
    /** The working and done pieces of the counts line, after the needs-you piece. */
    countsRest: (working: number, done: number) => ` · ${working} working · ${done} done today`,
    /** IDX-1602: the one list. Three plain groups, each an empty line when it has nothing (no icon over it). */
    list: {
      answer: 'Answer',
      review: 'Review',
      /** ticket 2019: said after the first line of a command that has more, so the line never reads as the whole of it. */
      moreLines: (n: number) => (n === 1 ? '+1 line' : `+${n} lines`),
      /** A work item whose owner chat finished its turn with nothing pending (it does not close the item). */
      ready: 'To review',
      helpers: (n: number) => (n === 1 ? '1 helper' : `${n} helpers`),
      /** The agent and model line of a working row: reported names only; nothing reported = nothing said. */
      agentModel: (agent: string, model: string | null) => (model ? `${agent} · ${model}` : agent),
      /** Hover of a time whose start the agent did not report. */
      sinceActivity: 'Since the last activity',
      /** A finished chat that wrote nothing readable. */
      noSummary: 'Finished without a written answer',
      /** The ask of a row that waits on you, when the request names nothing more. */
      askPlan: 'Plan ready for your OK',
      askForm: 'A form waits for your answer',
      askQuestions: 'Several questions wait for you',
      askTerminal: 'Waiting for you in the terminal',
      askLoading: 'Loading the request…',
      askFailed: 'Stopped with an error',
    },
    more: (n: number) => `Show ${n} more`,
    less: 'Show fewer',
    noProject: 'No project',
    /** Needs you row. */
    moreInChat: (n: number) => `+${n} more in this chat`,
    answer: 'Answer',
    openChat: WORDS.inbox.openChat,
    open: 'Open',
    /** What Copy command and Copy summary say they copied. */
    commandWord: 'Command',
    summaryWord: 'Summary',
    readerLabel: (chat: string) => `Reading ${chat}`,
    /** After an answer. */
    allowed: 'Allowed',
    denied: 'Denied',
    /** Row menu. */
    menu: 'More for this chat',
    copyCommand: 'Copy command',
    copyHandoff: WORDS.inbox.copySummary,
    /** Done row. */
    review: 'Review',
    failed: 'Failed',
    /** Done row, line 2, in place of a written answer's first sentence when the chat failed. */
    failedLine: 'Failed',
    files: (n: number, add: number, del: number) => `${n} ${n === 1 ? 'file' : 'files'} +${add} −${del}`,
    /** IDX-1259 round 2 (owner sweep): what each fold holds, said once beside its name. */
    unsavedHint: 'Projects with changes not committed or not pushed',
    ticketsHint: 'Chats whose title or branch names a ticket',
    /** A working row never shows a raw tool line ("Bash sleep 600"): a shell command is this, in words. */
    runningCommand: 'Running a command',
    ticketChats: (n: number) => (n === 1 ? '1 chat' : `${n} chats`),
    ticketNoJira: 'From chat titles and branches on this Mac; Jira is not read.',
  },
} as const;
