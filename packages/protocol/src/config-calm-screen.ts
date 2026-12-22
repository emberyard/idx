/**
 * ticket 1877 (prototype, not for merge): words and sizes of the calmer main screen. Every part is off unless the page carries its switch
 * (`data-proto` on the root element, see the renderer's look/proto.ts).
 */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const CALM_PROTO = {
  /** Root attribute (space separated parts) and the event that says it changed. */
  event: 'idx-proto',
  parts: ['details', 'turn', 'sidebar', 'box', 'marks'],
  card: {
    /** px: the card, and the chat column width from which it stands beside the chat (narrower: one line). */
    width: 280,
    besideFrom: 1000,
    /** px: from here the reading column has free space on both sides, so nothing has to move over for the card. */
    noPadFrom: 1700,
    /** Helpers and jobs listed before "N more". */
    maxRows: 4,
  },
  copy: {
    chat: 'This chat',
    hide: 'Hide chat facts',
    show: 'Show chat facts',
    where: 'This Mac',
    changedFiles: (n: number): string => count(n, 'file changed', 'files changed'),
    noChanges: 'No changes',
    changes: 'Changes',
    openChanges: 'Open changes',
    running: 'Running',
    helpers: (n: number): string => count(n, 'helper', 'helpers'),
    jobs: (n: number): string => count(n, 'job', 'jobs'),
    moreRunning: (n: number): string => `${n} more`,
    worked: 'Worked',
    context: 'Context',
    plan: 'Plan',
    week: 'Week',
    startFresh: 'Start fresh with notes',
    stop: (name: string): string => `Stop ${name}`,
    stopAsk: (name: string): string => `Stop ${name}?`,
    copyBranch: 'Copy branch name',
  },
} as const;
export type CalmProtoPart = (typeof CALM_PROTO.parts)[number];
