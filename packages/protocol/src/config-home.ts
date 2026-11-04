/**
 * IDX-727 (IDX-706 plan 4.3, reshaped by the IDX-737 simplicity review): Home, the page a main window lands on when nothing is in front.
 * Rules only, from data the window already holds (attention, chat labels, recap, project cards, snoozes); no model, no network, no Jira call.
 * A read-only display, so no Labs switch (roadmap rule). No new state words: rows use the attention states (`ATTENTION_STATE`).
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

const DAY = 86_400_000;

export const HOME_PAGE = {
  /**
   * Sections, top to bottom on a narrow page. Never reordered. IDX-879: Home says only what the sidebar does not. Needs you is not here
   * (the sidebar's Needs you list is the one place for blocked chats) and the open projects are not here (the sidebar is the one project list).
   */
  sections: ['review', 'working', 'pickUp', 'unsaved', 'tickets'] as const,
  /** Page width (CSS px) from which the sections sit in 2 or 3 columns, and which sections each column holds (top to bottom). */
  columns: [
    { minPx: 2400, layout: [['review', 'working'], ['pickUp', 'unsaved'], ['tickets']] },
    { minPx: 1100, layout: [['review', 'working'], ['pickUp', 'unsaved', 'tickets']] },
  ] as const,
  /** Pick up where you left: this many chats you touched last (not already listed above). */
  pickUpMax: 5,
  /** Ready for review: a chat that names a pull request counts for this long after its last activity. */
  prSeenMs: 7 * DAY,
  /** Ready for review / Unsaved work / My tickets: at most this many rows each; the rest are counted in a quiet line. */
  rowsMax: 12,
  /** My tickets: chats that name a ticket, active in this window of time. */
  ticketWindowMs: 30 * DAY,
  copy: {
    title: 'Home',
    navLabel: 'Home',
    paletteCommand: 'Home',
    sections: {
      review: 'Ready for review',
      working: 'Working',
      pickUp: 'Recent chats',
      unsaved: 'Unsaved work in old folders',
      tickets: 'My tickets',
    },
    empty: {
      review: 'No unread replies or pull requests to look at.',
      working: 'No chat is working.',
      pickUp: 'No recent chats.',
      unsaved: 'No old folder holds unsaved work.',
      tickets: 'No chat names a ticket yet.',
    },
    /** Where a row's fact came from, when it is not an attention state word. */
    prSeen: (n: number) => `PR #${n}`,
    asked: 'You asked',
    recapLoading: 'Reading…',
    noRecap: 'No words yet',
    more: (n: number) => `${n} more`,
    ticketChats: (n: number) => (n === 1 ? '1 chat' : `${n} chats`),
    ticketNoJira: 'From chat titles and branches on this Mac; Jira is not read.',
    noProject: 'No project',
    /** IDX-790: an empty Home is one next step, not six zero cards. */
    nextTitle: 'Open a folder to start',
    openFolder: 'Open a folder',
    newChat: 'New chat',
    nextHint: 'A project is a folder on this Mac; its chats work in it. You can also drop a folder here, or start a chat without one.',
    /** IDX-925: projects exist but none is open in this window. */
    closedTitle: 'No project is open in this window',
    closedHint: 'Your projects are closed in this window, not gone. Reopen one from Projects.',
    openProjects: 'Open Projects',
    /** IDX-879: projects are open but nothing is ready, working, recent, unsaved or ticketed: one quiet line, not a second project list. */
    quiet: 'Nothing new here. Your projects and anything that needs you are in the sidebar.',
  },
} as const;

export type HomeSectionId = (typeof HOME_PAGE.sections)[number];
