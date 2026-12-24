/**
 * Ticket 1909: Settings ▸ Data ▸ Hide passwords in stored chats. New rows are masked as they are written (`secret-mask.ts`); this is the
 * person's own button for rows written before that. It never runs by itself. Words and pacing only.
 */
const n = (v: number): string => v.toLocaleString('en-US');
const rows = (v: number): string => (v === 1 ? '1 place' : `${n(v)} places`);

export const HIDE_STORED = {
  /** One slice works at most this long, then the engine answers everything else for `pauseMs`. */
  sliceMs: 12,
  pauseMs: 20,
  /** How often the card asks for the state while a pass runs. */
  pollMs: 500,
  copy: {
    section: 'Passwords in chats',
    label: 'Hide passwords in stored chats',
    help: 'New chats already hide them. This finds and hides older ones, only when you press it.',
    more: 'Looks for passwords, keys and tokens in the messages, commands, results, approvals and chat names saved on this Mac, and puts •••• in their place. The rest of each text stays as it is.',
    check: 'Check',
    stop: 'Stop',
    hide: 'Hide them…',
    checking: (looked: number, total: number) => `Checking… ${n(looked)} of ${n(total)}`,
    hiding: (done: number, total: number) => `Hiding… ${n(done)} of ${n(total)}`,
    none: 'Nothing found.',
    found: (count: number) => `Found in ${rows(count)}. Nothing is changed yet.`,
    done: (count: number) => `Hidden in ${rows(count)}. An open chat shows it after you reopen it.`,
    stopped: (count: number) => `Stopped. Hidden in ${rows(count)} so far.`,
    failed: 'This stopped with an error. Check again to go on; what was hidden stays hidden.',
    confirmTitle: 'Hide passwords in stored chats?',
    confirmBody: (count: number) => `Puts •••• over the passwords, keys and tokens found in ${rows(count)}, your own messages included. This cannot be undone.`,
    confirmKeeps: 'Backups made before now, and the files the agents keep themselves, still hold the old text. Change any password that was in a chat.',
    confirm: 'Hide them',
    cancel: 'Cancel',
  },
} as const;
