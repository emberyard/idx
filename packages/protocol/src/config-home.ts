/**
 * IDX-727 Home, replaced by the Inbox in IDX-1163 (wave 2): one page that shows every chat that needs you, every chat that is working and
 * what finished today. It reads data the window already holds plus two host calls (`session.messages` limit 1 for a waiting chat whose
 * request is not loaded, `session.results` for Done today). No model, no Jira call. The view id stays `home`.
 * One file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

import { WORDS } from './config.js';

const DAY = 86_400_000;

export const HOME_PAGE = {
  /** Page width (CSS px) from which the three columns sit side by side, and from which two do. Below the second, one column. */
  threeColumnsMinPx: 1700,
  twoColumnsMinPx: 1280,
  /** Column weights when three sit side by side (800 / 520 / 510 of a 1926 main area). */
  columnFlex: { needs: 1.6, working: 1.05, done: 1 },
  /** With nothing waiting (and other columns busy) the Needs you column is this wide (CSS px): a calm block, and Working and Done take the rest. */
  calmColumnPx: 320,
  /** Working shows this many rows, Done today this many; "Show n more" adds the rest. */
  workingShown: 12,
  doneShown: 5,
  /** Needs you shows every row; past this many the column is windowed (`ui/VirtualList`). */
  needsVirtualiseOver: 20,
  /** A virtual row's height (px): the row is a fixed height only in the windowed case. */
  needsRowPx: 148,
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
  quietAmberMs: 5 * 60_000,
  /** ticket 1183: a working row shows "quiet" only when output stopped this long after the run began (else it repeats the elapsed time beside it). */
  quietSameMs: 5000,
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
  /** The page counts as narrow (one-line command, no last-output age) under this width (px). */
  narrowPx: 1100,
  /** How long "Copied" stays after Copy handoff. */
  copiedMs: 1_600,
  /** Longest reason / summary line (characters) kept for a row. */
  summaryChars: 180,
  copy: {
    title: 'Inbox',
    navLabel: 'Inbox',
    paletteCommand: 'Inbox',
    countsNothing: 'Nothing needs you',
    /** IDX-1259 (pages): the page's keys, said once under Needs you. The card's own keys sit on its buttons. */
    keyHints: [
      { keys: ['j', 'k'], word: 'Move' },
      { keys: ['Enter'], word: 'Open chat' },
      { keys: ['a'], word: 'Allow' },
      { keys: ['d'], word: 'Deny' },
      { keys: ['h'], word: WORDS.inbox.copySummary },
    ],
    /** The working and done pieces of the counts line, after the needs-you piece. */
    countsRest: (working: number, done: number) => ` · ${working} working · ${done} done today`,
    columns: { needs: 'Needs you', working: 'Working', done: 'Done today', failed: 'Failed' },
    /** IDX-1602: the one list. Three plain groups, each an empty line when it has nothing (no icon over it). */
    list: {
      emptyNeeds: 'Nothing needs you',
      emptyWorking: 'Nothing is working',
      emptyDone: 'Nothing finished yet today',
      answer: 'Answer',
      review: 'Review',
      /** ticket 2019: the line's way to the whole request (Always allow, a note to the agent). */
      wholeRequest: 'Show the whole request',
      hideAnswer: 'Hide',
      /** ticket 2019: said after the first line of a command that has more, so the line never reads as the whole of it. */
      moreLines: (n: number) => (n === 1 ? '+1 line' : `+${n} lines`),
      /** A work item whose owner chat finished its turn with nothing pending (it does not close the item). */
      ready: 'To review',
      working: 'Working now',
      helpers: (n: number) => (n === 1 ? '1 helper' : `${n} helpers`),
      /** The agent and model line of a working row: reported names only; nothing reported = nothing said. */
      agentModel: (agent: string, model: string | null) => (model ? `${agent} · ${model}` : agent),
      /** A finished chat that wrote nothing readable. */
      noSummary: 'Finished without a written answer',
      /** The ask of a row that waits on you, when the request names nothing more. */
      askPlan: 'Plan ready for your OK',
      askForm: 'A form waits for your answer',
      askQuestions: 'Several questions wait for you',
      askTerminal: 'Waiting for you in the terminal',
      askLoading: 'Loading the request…',
      askLimit: 'Stopped at a usage limit',
      askFailed: 'Stopped with an error',
      /** The two quiet links under the list. */
      unsavedLink: (n: number) => (n === 1 ? '1 project has unsaved work' : `${n} projects have unsaved work`),
      ticketsLink: (n: number) => (n === 1 ? '1 ticket in your chats' : `${n} tickets in your chats`),
      listClose: 'Close',
      /** The limit line under the title: "<account> 18% left this week · resets Fri 03:30". `left` is worded by `limitPercentText`. */
      limitLine: (account: string, left: string, window: string, resets: string) => `${account} ${left} ${window} · ${resets}`,
      limitWindowWeek: 'this week',
      limitWindowOther: (name: string) => `in the ${name} window`,
    },
    empty: {
      needs: 'All clear',
      working: 'No chat is working',
      done: 'Nothing finished today',
    },
    /** ticket 1179: "nothing needs you" is a calm page, not a bare line. What it means, then ONE next step. */
    calm: {
      title: 'All clear',
      /** Says what lands here, once. */
      meaning: 'When a chat needs an OK, an answer or a look, it shows up here.',
      /** The Needs you column when other columns have content. */
      columnMeaning: 'Chats that need you show up here.',
      lastAnswered: (age: string) => `Last answered ${age} ago`,
      startChat: 'Start a chat',
      /** No project exists yet. The button keeps the verb; the title names the empty list. */
      noProjectTitle: 'No chats yet',
      noProjectMeaning: 'You do not need a project. The chat gets its own folder, and you can move it into a project later.',
      addProject: 'Add a project',
      /** ticket 1183: what the three columns will hold, under the one next step of a fresh Inbox (a word and a short line each). */
      explain: [
        { id: 'needs', word: 'Needs you', line: 'A request waiting for your OK or an answer' },
        { id: 'done', word: 'To review', line: 'Finished work, with a way into the changes' },
        { id: 'working', word: 'Working', line: 'Chats that are busy right now' },
      ],
      /** ticket 1259 (large display): the small invented Inbox drawn beside the empty state. */
    },
    /** First launch / no chat at all: one line and one next step. */
    nextTitle: 'A project is a folder on this Mac.',
    openFolder: 'Open a folder',
    closedTitle: 'No project is open in this window',
    openProjects: 'Open Projects',
    more: (n: number) => `Show ${n} more`,
    less: 'Show fewer',
    noProject: 'No project',
    /** Working row. */
    working: 'Working',
    stop: 'Stop this chat',
    elapsed: (t: string) => t,
    quiet: (t: string) => `No new output for ${t}`,
    look: 'Stuck',
    /** Needs you row. */
    moreInChat: (n: number) => `+${n} more in this chat`,
    denyNote: 'Deny with a note…',
    askEdit: (file: string) => `Edit ${file}`,
    failedChip: 'Failed',
    needsChip: 'Needs you',
    answer: 'Answer',
    openPlan: 'Open plan',
    openChat: 'Open chat',
    loadingRequest: 'Loading the request…',
    otherQuestions: 'Several questions',
    /** After an answer. */
    allowed: 'Allowed',
    denied: 'Denied',
    answered: (choice: string) => `Answered: ${choice}`,
    answerFailed: 'Could not send that answer. Open the chat to look at it.',
    /** Row menu. */
    menu: 'More for this chat',
    copyCommand: 'Copy command',
    copyHandoff: WORDS.inbox.copySummary,
    copied: 'Copied',
    copyFailed: 'Could not copy',
    /** Done row. */
    review: 'Review',
    failed: 'Failed',
    /** Done row, line 2, in place of a written answer's first sentence when the chat failed. */
    failedLine: 'Failed',
    noWrittenAnswer: 'Finished without a written answer',
    files: (n: number, add: number, del: number) => `${n} ${n === 1 ? 'file' : 'files'} +${add} −${del}`,
    unread: 'New',
    /** Folds under Done today. */
    unsaved: 'Unsaved work',
    tickets: 'My tickets',
    /** IDX-1259 round 2 (owner sweep): what each fold holds, said once beside its name. */
    unsavedHint: 'Projects with changes not committed or not pushed',
    ticketsHint: 'Chats whose title or branch names a ticket',
    /** A working row never shows a raw tool line ("Bash sleep 600"): a shell command is this, in words. */
    runningCommand: 'Running a command',
    ticketChats: (n: number) => (n === 1 ? '1 chat' : `${n} chats`),
    ticketNoJira: 'From chat titles and branches on this Mac; Jira is not read.',
    keys: 'J K move · Return opens · 1 allow · 3 deny · H copies the handoff',
    /** A chat that sits Idle a long time is not listed; the project line of an unsaved folder. */
    unsavedAge: (t: string) => t,
  },
} as const;
