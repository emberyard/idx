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
  /** Press-and-hold to allow a serious request (the iPhone app's hold time). */
  holdMs: 1200,
  copy: {
    title: 'Inbox',
    /** Under ten seconds ago. */
    now: 'now',
    /** Bottom tabs, in order (ids are routes). */
    tabs: { inbox: 'Inbox', projects: 'Projects', usage: 'Usage' } as Readonly<Record<'inbox' | 'projects' | 'usage', string>>,
    /** Short words for the one-row Appearance switch ("System default" did not fit a small phone). */
    themes: { system: 'System', light: 'Light', dark: 'Dark' } as Readonly<Record<'system' | 'light' | 'dark', string>>,
    /** The Mac card. Same words as the iPhone app (PHONE_NATIVE.mac) so the two read alike. */
    mac: {
      name: 'Your Mac',
      online: 'Connected',
      connecting: 'Connecting…',
      offline: 'Not reachable',
      unpaired: 'This phone was removed on the Mac',
      /** The Mac was last heard from at this time ("1:46 PM"). */
      lastSeen: (time: string): string => `Last seen ${time}`,
      neverSeen: 'Not heard from since this page opened',
      retry: 'Try again',
      /** Lists shown while offline come from this phone, with their time. */
      asOf: (time: string): string => `Lists below are from ${time}`,
      unknown: 'Nothing is saved on this phone yet, so there is nothing to show. Your chats appear when the Mac is back.',
      chatUnknown: 'This chat loads when your Mac answers.',
      unpairedHelp: 'On your Mac, open Settings ▸ Phone, show the pairing code and scan it with this phone.',
      openSettings: 'Mac and phone settings',
    },
    /** Offline with kept lists and nothing waiting: true at that time, maybe not now. */
    nothingNeededAt: (time: string): string => `Nothing needed you at ${time}.`,
    settingsButton: 'Settings',
    /** A needs-you card in the Inbox (same words as the iPhone app). */
    needs: {
      later: 'Later',
      review: 'Review',
      answer: 'Answer',
      open: 'Open',
      question: 'Asks you a question',
      plan: 'Has a plan for you to approve',
      form: 'Has a form for you',
      checking: 'Reading the request…',
      seriousHint: 'Serious: open it to read the whole command first.',
      allowOffline: 'Allow works again when your Mac is back.',
    },
    loading: 'Loading your chats',
    newChat: 'New chat',
    seeAll: (n: number): string => `See all ${n}`,
    /** A running chat's live line: how long since the last step, then what it last did. */
    runningFor: (ago: string | null): string => (ago ? `active ${ago} ago` : 'active now'),
    doneToday: 'Done today',
    doneEmpty: 'Nothing finished today.',
    failed: 'Stopped with an error',
    newReply: 'New reply',
    projectsEmpty: 'No projects yet. Add a folder from your Mac, or start one here.',
    projectFacts: { chats: (n: number): string => `${n} chat${n === 1 ? '' : 's'}`, needs: (n: number): string => `${n} need${n === 1 ? 's' : ''} you`, running: (n: number): string => `${n} running` },
    approval: {
      needsYou: 'Needs you',
      command: 'Command',
      copy: 'Copy',
      copied: 'Copied',
      showAll: 'Show the whole command',
      seriousTitle: 'Read this before you allow it',
      hold: 'Hold to allow',
      holding: 'Keep holding…',
      holdHint: 'Press and hold for about a second. Letting go early sends nothing.',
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
