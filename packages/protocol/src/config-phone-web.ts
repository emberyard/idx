/**
 * IDX-922: the words and numbers of the phone web app (apps/phone) that the iPhone app does not already share through PHONE_REMOTE,
 * PHONE_V2 and PHONE_CHAT_V2. The web app stays a full client (it is the only one on Android, iPad and a phone without the iPhone
 * app), but it reads the same shared words wherever one exists, so the two never drift. One file (not config.ts) so parallel work
 * does not collide. Browser-safe.
 */
export const PHONE_WEB = {
  /** The lists last read from the Mac, kept on this phone so an offline open shows them (with their time) instead of nothing. */
  cache: {
    key: 'idx.phone.lastLists',
    /** Lists older than this are not shown at all: a week-old Needs you is worse than "unknown". */
    maxAgeMs: 3 * 24 * 60 * 60_000,
    /** Chats kept: the newest by activity (a phone with thousands of chats keeps a sane amount). */
    maxSessions: 200,
  },
  /** Rows a Home section lists before "See all" (Needs you always lists everything). */
  runningMax: 6,
  /** Skeleton rows while the first lists load. */
  skeletonRows: 3,
  /** A failed tool step shows this many of its last output lines, open, wrapped (the rest behind Show all). */
  failedTailLines: 8,
  copy: {
    title: 'Inbox',
    /** Under ten seconds ago. */
    now: 'now',
    /** Bottom tabs, in order (ids are routes). */
    tabs: { inbox: 'Inbox', projects: 'Projects', usage: 'Usage', settings: 'Settings' } as Readonly<Record<'inbox' | 'projects' | 'usage' | 'settings', string>>,
    mac: {
      online: 'Mac connected',
      connecting: 'Connecting to your Mac…',
      offline: 'Mac not reachable',
      unpaired: 'This phone is not paired',
      /** The Mac was last heard from this long ago ("4m"). */
      lastSeen: (ago: string): string => `Last seen ${ago} ago`,
      neverSeen: 'Not heard from since this page opened',
      retry: 'Try now',
      /** Lists shown while offline come from this phone, with their time. */
      asOf: (time: string): string => `Lists from ${time}. They update when your Mac is back.`,
      unknown: 'Your chats show here once your Mac answers.',
      chatUnknown: 'This chat loads when your Mac answers.',
      unpairedHelp: 'On your Mac, open Settings ▸ Phone, show the pairing code and scan it with this phone.',
    },
    loading: 'Loading your chats',
    newChat: 'New chat',
    seeAll: (n: number): string => `See all ${n}`,
    /** A running chat's live line: how long since the last step, then what it last did. */
    runningFor: (ago: string): string => `active ${ago} ago`,
    doneToday: 'Done today',
    doneEmpty: 'Nothing finished today.',
    failed: 'Stopped with an error',
    newReply: 'New reply',
    projectsEmpty: 'No projects yet. Add a folder from your Mac, or start one here.',
    projectFacts: { chats: (n: number): string => `${n} chat${n === 1 ? '' : 's'}`, needs: (n: number): string => `${n} need${n === 1 ? 's' : ''} you`, running: (n: number): string => `${n} running` },
    approval: {
      /** Shown above the command so the reader knows what Allow runs. */
      runs: 'Runs on your Mac',
      showAll: 'Show the whole command',
      highConfirm: 'Allow anyway',
      highLine: 'This can delete work. Read the whole command first.',
    },
    composer: {
      send: 'Send',
      stop: 'Stop',
      offline: 'Your Mac is not reachable. Sending waits until it is back.',
    },
    output: {
      showAll: (n: number): string => `Show all ${n} lines`,
      showLess: 'Show less',
      copy: 'Copy output',
      copied: 'Copied',
    },
    changes: {
      loading: 'Loading the changes',
      offline: 'The changes load when your Mac is reachable.',
      failed: 'Could not load the changes.',
      retry: 'Try again',
    },
    folders: { loading: 'Reading folders on your Mac', failed: 'Could not read the folders on your Mac.', offline: 'Folders load when your Mac is reachable.' },
    screenError: {
      title: 'This screen could not be shown',
      body: 'Something the Mac sent did not fit. Nothing was changed.',
      retry: 'Try again',
      home: 'Go to Inbox',
    },
    settings: { details: 'Connection details' },
  },
} as const;
