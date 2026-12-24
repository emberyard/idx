/**
 * Ticket 1899: iPhone alerts sent by this Mac straight to Apple (APNs), their buttons, and the Mail-style row swipe. Words and numbers
 * only, imports nothing (browser and phone safe). The text of an alert keeps the rule of `PHONE_REMOTE.push`: project, chat and state.
 *
 * Apple, read 24 Dec 2026 ("Establishing a token-based connection to APNs", "Sending notification requests to APNs", "Generating a remote
 * notification"): an ES256 token used for 20 to 60 minutes, HTTP/2 on 443, at most 4096 bytes, a collapse id of at most 64 bytes.
 */
export const PHONE_APNS = {
  /** The phone compat feature id and the channel id a subscription is stored under. */
  featureId: 'alerts-apns',
  channel: 'apns' as const,
  /** Host `settings` row holding `{ ref, keyId, teamId }` (the key itself is only a secret-store ref). */
  settingsKey: 'phone:apns',
  /** Where a phone's token belongs: a build signed for development answers only on the sandbox service. */
  origins: { sandbox: 'https://api.sandbox.push.apple.com', production: 'https://api.push.apple.com' } as const,
  /** The only apps this Mac sends alerts to (the stable iPhone app and Nightly). */
  topics: ['dev.emberyard.idx.phone', 'dev.emberyard.idx.phone.nightly'] as const,
  /** A signed token is reused this long (Apple: at least 20, at most 60 minutes). */
  jwtReuseMs: 45 * 60_000,
  maxPayloadBytes: 4096,
  /** `apns-priority`: 10 = show at once. */
  priority: '10',
  collapseChars: 64,
  /** The connection to Apple is closed after this long without an alert. */
  idleMs: 5 * 60_000,
  /** Apple's answers that mean "the signed token is not good any more": make a new one and try once more. */
  staleTokenReasons: ['ExpiredProviderToken', 'InvalidProviderToken'] as readonly string[],
  maxKeyChars: 2000,
  /** Apple's Key ID and Team ID are 10 letters and digits. */
  idChars: 10,
  /** Apple names the file it gives you AuthKey_<Key ID>.p8. */
  keyFile: /^AuthKey_([A-Z0-9]{10})(?: ?\(\d+\))?\.p8$/,
  /** Settings search words for the card (never shown). */
  searchWords: 'push notifications apple apns key p8 team id iphone alert',
  copy: {
    title: 'iPhone alerts',
    intro: 'This Mac sends alerts to the iPhone app straight through Apple. For that it needs a key from your Apple developer account. The key stays in this Mac\'s secret store; it is never sent to a phone.',
    ready: 'Ready. This Mac can send alerts to your iPhone.',
    /** Nothing is saved yet. */
    none: 'Off. Add your Apple push key to get alerts in the iPhone app.',
    missing: (what: readonly string[]): string => `Off. Still missing: ${what.join(', ')}.`,
    locked: 'Off. This Mac\'s secret store cannot be opened, so the key cannot be read.',
    parts: { key: 'the key file', keyId: 'the Key ID', teamId: 'the Team ID' },
    key: 'Key file',
    keyHelp: 'The file Apple gives you once, named AuthKey_….p8.',
    keySaved: (hint: string): string => `Saved (${hint})`,
    choose: 'Choose file…',
    chooseOther: 'Choose another file…',
    chosen: (name: string): string => `${name}, not saved yet`,
    keyId: 'Key ID',
    keyIdHelp: '10 letters and digits, shown beside the key in your Apple developer account.',
    teamId: 'Team ID',
    teamIdHelp: '10 letters and digits, under Membership details in your Apple developer account.',
    save: 'Save',
    remove: 'Remove key',
    keep: 'Keep it',
    removeTitle: 'Remove the push key?',
    removeBody: 'Your iPhone gets no more alerts from this Mac until you add a key again. The key file in your Apple account is not changed.',
    badKey: 'That file is not an Apple push key. Choose the .p8 file from your Apple developer account.',
    badId: (what: string): string => `The ${what} is 10 letters and digits.`,
    keyMissing: 'Choose the key file first.',
    lockedSave: 'This Mac\'s secret store cannot be opened, so the key was not saved.',
    badTarget: 'That is not an iPhone alert address from this app.',
  },
} as const;

/** What an iPhone alert is, as its button set (Apple calls it a category; an id has no ':' or '-'). */
export const PHONE_ALERT_CATEGORIES = ['approval', 'review', 'question', 'finished'] as const;
export type PhoneAlertCategory = (typeof PHONE_ALERT_CATEGORIES)[number];

export const PHONE_ALERTS = {
  /**
   * The buttons. Every one opens the app: with `opensAppToForeground: false` the app is not told about the press when it was closed (Expo's
   * own type notes, 58.1.7), so an answer pressed on the lock screen could be lost without a word.
   */
  actions: { allow: 'allow', deny: 'deny', review: 'review', reply: 'reply' } as const,
  /** How long an answer pressed on an alert waits for the Mac before the app says it was not sent. */
  waitForMacMs: 20_000,
  /** An alert never shows the command, so Allow is offered only for one short enough to be read whole on the card it opens (the Inbox card's figures). */
  commandChars: 36,
  commandLines: 3,
  copy: {
    allow: 'Allow',
    deny: 'Deny',
    review: 'Review',
    reply: 'Reply',
    replySend: 'Send',
    replyPlaceholder: 'Message',
    /** An answer that did not go. The request stays where it is. */
    notSentTitle: 'Your answer was not sent',
    noMac: 'Your Mac could not be reached. The request still waits for you in this chat.',
    changed: 'That request was already answered or has changed. Nothing was sent.',
    needsReview: 'This one has to be read first. Nothing was sent.',
    refused: 'Your Mac did not take the answer. The request still waits for you in this chat.',
    replyKeptTitle: 'Your reply was not sent',
    replyKept: 'It is in the message box of this chat.',
    settings: {
      turnOn: 'Turn on alerts',
      turnOnHint: 'Your iPhone asks you once.',
      off: 'Off',
      /** The iPhone's own switch is off: only iOS Settings can turn it on again. */
      blocked: 'Off in iOS Settings',
      openSettings: 'Open iOS Settings',
      blockedNote: 'Alerts for this app are off in iOS Settings. Turn them on there.',
      noKey: 'Not set up on your Mac',
      noKeyNote: 'Your Mac has no Apple push key yet. On the Mac, open Settings, then Phone, then iPhone alerts.',
      oldMac: 'Needs a newer Mac app',
      oldMacNote: 'Update the app on your Mac to get alerts on this iPhone.',
      failed: 'This iPhone could not turn alerts on. Try again.',
    },
  },
} as const;

/**
 * The row swipe, like Mail: a slow drag rests with the buttons open, a long one runs the outer button. A button marked as needing a tap
 * (Deny) never runs from the drag alone.
 */
export const PHONE_SWIPE = {
  buttonPt: 74,
  /** Past this share of the row's width a release runs the outer button. */
  fullShare: 0.58,
  /** A slow release rests open once this share of the buttons shows. */
  restShare: 0.5,
  /** A flick faster than this (points a second) opens or closes the row whatever the distance. */
  flickPtPerSec: 500,
  /** Sideways travel before the row moves, and the up or down travel that hands the touch to the list. */
  startPt: 12,
  failPt: 10,
  /** How the row settles (no bounce) and how much a drag with nothing under it gives. */
  settleMs: 220,
  resist: 0.2,
} as const;
