/**
 * IDX-922: the words and numbers of the phone web app (apps/phone) that the iPhone app does not already share through PHONE_REMOTE,
 * PHONE_V2 and PHONE_CHAT_V2. The web app stays a full client (it is the only one on Android, iPad and a phone without the iPhone
 * app), but it reads the same shared words wherever one exists (PHONE_NATIVE for the redesign's Mac card, cards and approvals), so the two never drift. One file (not config.ts) so parallel work
 * does not collide. Browser-safe.
 */
import { PHONE_NATIVE } from './config-phone-native.js';

export const PHONE_WEB = {
  /** The lists last read from the Mac, kept on this phone so an offline open shows them (with their time) instead of nothing. */
  cache: {
    key: 'idx.phone.lastLists',
    /** Bump when the cached shape changes. An older blob is ignored. */
    version: 2,
    /** Lists older than this are not shown at all: a week-old Needs you is worse than "unknown". */
    maxAgeMs: 3 * 24 * 60 * 60_000,
    /** Chats kept: the newest by activity (a phone with thousands of chats keeps a sane amount). */
    maxSessions: 200,
  },
  /** Messages waiting to send, one list per chat, so a reload does not lose them. */
  /** `queueKey`: what still has to be sent. The other three are the lists of the version before, read once. */
  outbox: { queueKey: 'idx.phone.queue', key: 'idx.phone.outbox', failedKey: 'idx.phone.failed-sends', idsKey: 'idx.phone.send-ids' },
  /** Ticket 1961: words typed in a chat and not sent, per chat, kept in this browser. */
  draftsKey: 'idx.phone.drafts',
  /** An Allow or Deny that has not been acknowledged, kept across a reload. */
  unsentKey: 'idx.phone.unsent-answers',
  /** Words of a raw refusal that mean the Mac already has an answer for this request (matched in lower case). */
  answeredMarks: ['already answered', 'not found', 'conflict', 'expired'] as readonly string[],
  /** Words that mean the answer may not have arrived (the phone could not tell). */
  unreachedMarks: ['timeout', 'timed out'] as readonly string[],
  /** Text handed in from the system share sheet, read once by New chat. */
  share: { key: 'idx.phone.shareDraft', maxChars: 8_000 },
  /** Rows a Home section lists before "See all" (Needs you always lists everything). */
  runningMax: 6,
  /** Skeleton rows while the first lists load. */
  skeletonRows: 3,
  /** A failed tool step shows this many of its last output lines, open, wrapped (the rest behind Show all). */
  failedTailLines: 8,
  /** Press-and-hold to allow a serious request: the iPhone app's hold time (`ios.motion.hold` in the tokens package, 1200 ms). */
  holdMs: 1200,
  /** iOS Text Size (Settings ▸ Display ▸ Text Size) scales the whole app, up to the iPhone app's Dynamic Type limit (`ios.maxFontScale`). */
  textScaleMax: 1.6,
  /** The body size the scale is measured against (the iPhone body text, 17 px). */
  textScaleBase: 17,
  /** IDX-1592 area 1: the on-screen keyboard counts as open when the visible height is this much shorter than the layout height (a pinch zoom or a small browser bar never does). */
  keyboard: { minShrinkPx: 120, maxScale: 1.05 },
  copy: {
    /** Ticket 1827: a picture in a chat (shown as a small preview the Mac cuts). */
    /** Ticket 1827: why Start is off (the sheet never leaves a dead button unexplained). */
    startWhy: { noAgent: 'No agent is ready on your Mac yet.', noText: 'Write a message to start.', noProject: 'Choose a project to start in.', confirmBypass: 'Confirm Run without asking for this project first.' },
    /** Ticket 1827: Load earlier messages. */
    earlier: { loading: 'Loading earlier messages', failed: "Couldn't load earlier messages. Try again." },
    picture: { alt: 'Picture in this chat', unavailable: 'Picture not available on this phone' },
    title: 'Inbox',
    /** Wide window, no chat open: the pane beside the list. */
    chooseChat: 'Choose a chat',
    /** The inbox section, as a sentence. Not a tracked label. */
    needCount: (n: number) => (n === 1 ? '1 needs you' : `${n} need you`),
    /** Under ten seconds ago. */
    now: 'just now',
    /** Relative and day words shared by the web and native phone apps. */
    time: {
      minAgo: (n: number): string => (n === 1 ? '1 min ago' : `${n} min ago`),
      hrAgo: (n: number): string => (n === 1 ? '1 hr ago' : `${n} hr ago`),
      dayAgo: (n: number): string => (n === 1 ? '1 day ago' : `${n} days ago`),
      today: 'today',
      yesterday: 'yesterday',
      checked: (clock: string): string => `checked ${clock}`,
    },
    /** Bottom tabs, in order (ids are routes). */
    tabs: { inbox: 'Inbox', projects: 'Projects', usage: 'Usage', settings: 'Settings' } as Readonly<Record<'inbox' | 'projects' | 'usage' | 'settings', string>>,
    /** Short words for the one-row Appearance switch ("System default" did not fit a small phone). */
    themes: PHONE_NATIVE.settings.themes as Readonly<Record<'system' | 'light' | 'dark', string>>,
    /** The Mac card. Same words as the iPhone app (PHONE_NATIVE.mac) so the two read alike. */
    mac: {
      name: PHONE_NATIVE.mac.fallbackName,
      online: PHONE_NATIVE.mac.connected,
      connecting: PHONE_NATIVE.mac.connecting,
      offline: PHONE_NATIVE.mac.offline,
      unpaired: PHONE_NATIVE.mac.removed,
      /** The Mac was last heard from at this time ("1:46 PM"). */
      lastSeen: PHONE_NATIVE.mac.lastSeen,
      neverSeen: 'Not heard from since this page opened',
      retry: PHONE_NATIVE.mac.retry,
      /** Lists shown while offline come from this phone, with their time. */
      asOf: PHONE_NATIVE.mac.listsFrom,
      unknown: PHONE_NATIVE.inbox.offlineHint,
      chatUnknown: 'This chat loads when your Mac answers.',
      /** IDX-942: the Mac answered, but the lists did not load. */
      listsFailed: 'Your Mac answered, but the lists did not load.',
      unpairedHelp: 'On your Mac, open Settings ▸ Phone, show the pairing code and scan it with this phone.',
      openSettings: PHONE_NATIVE.mac.openSettings,
    },
    /** Offline with kept lists and nothing waiting: true at that time, maybe not now. */
    nothingNeededAt: PHONE_NATIVE.inbox.nothingNeededAt,
    settingsButton: PHONE_NATIVE.inbox.settings,
    /** A needs-you card in the Inbox (same words as the iPhone app). */
    needs: {
      later: 'Later',
      review: PHONE_NATIVE.needs.review,
      answer: PHONE_NATIVE.needs.answer,
      open: PHONE_NATIVE.needs.open,
      question: PHONE_NATIVE.needs.question,
      plan: PHONE_NATIVE.needs.plan,
      form: PHONE_NATIVE.needs.form,
      checking: PHONE_NATIVE.needs.checking,
      seriousHint: PHONE_NATIVE.needs.seriousHint,
      allowOffline: PHONE_NATIVE.needs.allowOffline,
      /** IDX-1180: a question card lists its first options; the rest are counted. */
      moreOptions: (n: number): string => `+${n} more`,
      /** Why a finished chat is in this section: checks, not a new reply. */
      checks: 'Checks failing',
      /** A message the phone could not hand to the Mac. */
      sendFailed: 'Message not sent',
      /** Ticket 1382: a chat the Mac's restart cut off and did not carry on by itself (or one waiting for you). Continue sends the restart note. */
      restart: 'Interrupted by restart',
      restartContinue: 'Continue',
      restartFailed: "Couldn't continue",
      /** Ticket 1827: a failed chat's card, as on the Mac. Retry sends the last message again; Dismiss clears the item without opening the chat. */
      failedRetry: 'Retry',
      failedDismiss: 'Dismiss',
      failedRetryFailed: "Couldn't retry. Open the chat to try again.",
      failedDismissFailed: "Couldn't dismiss. Try again.",
      /** Section title with the same number as the tab badge. */
      heading: (n: number): string => `Needs you · ${n}`,
    },
    loading: 'Loading your chats',
    newChat: 'New chat',
    /** IDX-1817 W-13: the word beside the folder-plus on Projects (the full name is its tooltip). */
    newProjectWord: 'New project',
    startChat: 'Start a chat',
    /** A finished chat whose reply had no sentence. */
    noMessage: 'Done. No message from the agent.',
    /** Ticket 1818: the line under a Done row while the Mac has not yet said what the answer was. */
    resultLoading: 'Loading the answer',
    willSend: 'Will send next',
    editQueued: 'Edit',
    removeQueued: 'Remove',
    sent: 'Sent',
    sending: 'Sending',
    sendFailed: 'Not sent',
    retrySend: 'Try again',
    alreadySent: 'Already sent. It can no longer be changed.',
    /** The call itself failed (offline, or an older Mac): the message is still queued. */
    queueChangeFailed: 'Could not change it. It is still queued. Try again.',
    seeAll: (n: number): string => `See all ${n}`,
    /** A running chat's live line: how long since the last step, then what it last did. */
    runningFor: (ago: string | null): string => (ago ? `Working · ${ago}` : 'Working'),
    doneToday: 'Done today',
    doneEmpty: 'Nothing finished today.',
    failed: 'Failed',
    /** The run-level actions under a chat that failed. */
    runError: {
      askFix: 'Ask agent to fix',
      askFixText: 'Please fix the error above.',
    },
    newReply: 'New reply',
    projectsEmpty: 'No projects yet. Add a folder from your Mac, or start one here.',
    projectFacts: { chats: (n: number): string => `${n} chat${n === 1 ? '' : 's'}`, needs: (n: number): string => `${n} need${n === 1 ? 's' : ''} you`, running: (n: number): string => `${n} running` },
    approval: {
      needsYou: PHONE_NATIVE.approval.needsYou,
      command: PHONE_NATIVE.approval.command,
      copy: 'Copy',
      copied: 'Copied',
      showAll: PHONE_NATIVE.approval.showAll,
      seriousTitle: PHONE_NATIVE.approval.seriousTitle,
      hold: PHONE_NATIVE.approval.hold,
      holding: PHONE_NATIVE.approval.holding,
      holdHint: PHONE_NATIVE.approval.holdHint,
      highLine: 'This can delete work. Read the whole command first.',
      /** Which answer did not reach the Mac. The card stays until the Mac accepts it. */
      unsentFor: (answer: string): string => `Your ${answer} didn't reach the Mac`,
      unsentRetry: 'Try again',
      /** The Mac refused because the request already has an answer. The card goes away. */
      answeredElsewhere: 'Already answered on your Mac',
      dismiss: 'Dismiss',
      changeAnswer: 'Change answer',
      why: 'Why',
      /** When it was asked, and which Mac. One fact, not a second clock. */
      context: (asked: string, mac: string): string => `Asked ${asked} · ${mac}`,
      alwaysChat: 'Always allow in this chat',
    },
    composer: {
      replyInstead: 'Reply instead…',
      /** IDX-1592 area 1: under a pinned request while the keyboard is up. */
      replyingInstead: 'Replying instead of answering. Nothing is allowed yet.',
      /** Ticket 1819: the pinned request shows one line; this says how much of the command is not shown, and that Review shows it all. */
      pinMoreLines: (n: number): string => `${n === 1 ? '1 more line' : `${n} more lines`} not shown. Review to read it all.`,
      send: 'Send',
      stop: 'Stop',
      offline: 'Your Mac is not reachable. A message you send waits here until it is back.',
      queued: (n: number): string => (n === 1 ? '1 message will send when your Mac is back.' : `${n} messages will send when your Mac is back.`),
      dictate: 'Dictate',
      dictateStop: 'Stop dictating',
      queueFull: 'This chat is already holding as many waiting messages as it can.',
      /** IDX-1256: the + at the left of the message box and the sheet it opens. */
      add: 'Add to your message',
      mention: 'Mention a file',
      mentionHint: 'Type @ and part of a file name. The agent finds it in the project.',
      paste: 'Paste',
      pasteHint: 'What you copied on this device.',
      filesOnMac: 'Files are added on your Mac.',
      /** IDX-1817 W-02: Add > Photo. The picture is shrunk on the phone, sent to the Mac, shown as a thumbnail, and goes with the next message. */
      photo: 'Photo',
      photoHint: 'Choose a picture from this device.',
      photoLabel: (n: number): string => `Picture ${n}`,
      photoRemove: 'Remove picture',
      photoSending: 'Sending picture…',
      photoMax: (n: number): string => `A message can carry ${n} pictures.`,
      /** The longest side a picture is shrunk to before it is sent, and the JPEG quality (0 to 1). */
      photoLongEdgePx: 2048,
      photoQuality: 0.8,
    },
    /** IDX-1256: the right pane on a tablet or a computer before a chat is chosen. */
    split: {
      pickChat: 'Choose a chat',
      pickProject: 'Choose a project',
      pickProjectHint: 'Its chats show in this pane.',
      openOldest: 'Open the oldest',
    },
    /** One quiet line under Inbox: what is moving, said only when there is something to say. */
    /** Folded tool steps in a chat. The answer stays outside the fold. */
    /** A running turn's count, in the present: no "Worked" while it is still working. */
    stepsNow: (n: number): string => (n === 1 ? '1 step' : `${n} steps`),
    work: (n: number): string => (n === 1 ? 'Worked · 1 step' : `Worked · ${n} steps`),
    /** IDX-1256: the desktop's closed work row when the turn's duration is known: "Worked for 1m 04s · 5 steps". */
    workedFor: (took: string, n: number): string => `Worked for ${took} · ${n === 1 ? '1 step' : `${n} steps`}`,
    /** IDX-1180: the live line says "quiet 40s" only after 30 s without output (the desktop's rule, POLISH T10). */
    quiet: 'quiet',
    /** The rest of the queue after the one request in your thumb. */
    showMoreWaiting: (n: number): string => (n === 1 ? '1 more waiting' : `${n} more waiting`),
    jumpLatest: 'Latest',
    howItRuns: 'How it runs',
    glance: (needs: number, running: number): string => {
      const parts = [
        needs > 0 ? `${needs} need${needs === 1 ? 's' : ''} you` : '',
        running > 0 ? `${running} running` : '',
      ].filter(Boolean);
      return parts.join(' · ');
    },
    output: {
      showAll: (n: number): string => `Show all ${n} lines`,
      showLess: 'Show less',
      copy: 'Copy output',
      copied: 'Copied',
    },
    /** IDX-1592: the chat menu and the read-only Details sheet. The action names come from `CHAT_ACTIONS` (phone-core `chatMenu.ts`), never spelled here. */
    chatMenu: {
      open: 'Chat menu',
      renameLabel: 'Chat name',
      renameSave: 'Save',
      cancel: 'Cancel',
      copied: 'Copied',
      noAnswer: 'No answer to copy yet',
      archiving: 'Archiving…',
      archivedNote: 'Archived. It is hidden from your lists.',
      restoring: 'Restoring…',
      restored: 'Back in your lists.',
      archivedTag: 'Archived',
      stopFailed: 'Could not stop the chat.',
      failed: 'The Mac did not take that. Nothing changed.',
      macOld: 'Update IDX on your Mac to use this from the phone.',
    },
    details: {
      open: 'Details',
      title: 'Details',
      readOnly: 'Read only',
      changed: (n: number): string => `Changed ${n}`,
      outputs: (n: number): string => `Outputs ${n}`,
      noChanges: 'No files changed in the last answer.',
      noOutputs: 'Nothing the last answer produced to show here.',
      moreOnMac: (n: number): string => `${n} more on the Mac.`,
      checks: 'Checks that ran',
      pictures: 'Pictures and documents',
      openInChanges: 'Open in Changes',
      macOnly: 'Undo and edits stay on the Mac.',
      loading: 'Loading the details',
      failed: 'Could not load the details.',
      close: 'Close',
    },
    changes: {
      loading: 'Loading the changes',
      offline: 'The changes load when your Mac is reachable.',
      failed: 'Could not load the changes.',
      /** Instead of "+0 −0" on a file the phone cannot show line by line. */
      binary: 'Binary',
      tooLarge: 'Too large',
      retry: PHONE_NATIVE.mac.retry,
      /** IDX-1166: a message that carries line comments shows the comments first; the whole text is one fold away (the Mac's words). */
      showFullMessage: 'Show the full message',
    },
    folders: { loading: 'Reading folders on your Mac', failed: 'Could not read the folders on your Mac.', offline: 'Folders load when your Mac is reachable.' },
    screenError: {
      title: 'This screen could not be shown',
      body: 'Something the Mac sent did not fit. Nothing was changed.',
      retry: PHONE_NATIVE.mac.retry,
      home: 'Go to Inbox',
    },
    settings: { details: 'Connection details', systemFollows: 'System follows this phone.' },
    /** The Inbox search: chat titles and projects on this phone (message text is searched on the iPhone app's Search tab). */
    search: { placeholder: 'Search chats and projects', none: 'No chat or project matches.', clear: 'Clear', chats: (n: number): string => `Chats · ${n}`, projects: (n: number): string => `Projects · ${n}`, more: (shown: number, total: number): string => `Showing ${shown} of ${total}` },
    /** A finished turn that stopped with an error: the next step is to say how to go on, never "answer its question". */
    result: { nextFailed: 'Next: it stopped with an error. Tell it how to go on, or open it on your Mac.', actionFailed: 'Reply' },
    newChatEmpty: {
      noProjectsYet: 'This chat is not in a project. You can move it into one later.',
      unknownYet: 'Projects and agents show once your Mac answers.',
      /** The paired Mac does not list a chat with no project. */
      updateMac: 'Update your Mac to start a chat without a project',
      /** Run without asking is a project setting. With no project chosen it is not offered. */
      bypassNeedsProject: 'Run without asking needs a project',
      /** The older new-chat screen has no chat without a project. Never the raw field error. */
      pickProject: 'Pick a project to start this chat.',
    },
  },
} as const;
