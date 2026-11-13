/** Wire facts copied from the host link (L3). This package is not on `dev` yet, so the phone does not import it. */
export const GUEST_TTL_MS = 12 * 60 * 60 * 1000;
export const PASSKEY_FRESH_MS = 15 * 60 * 1000;
export const MAX_DEVICE_NAME = 60;

/** Guest may only read. Same set as the host's `LINK_HOST.guestMethods`. */
export const GUEST_METHODS = [
  'host.ping', 'host.version', 'host.hello', 'profile.list', 'project.list', 'session.list', 'session.messages',
  'attention.list', 'safety.get', 'session.result', 'session.results', 'session.diff', 'account.usage', 'phone.usage',
  'labs.get', 'project.cards', 'session.search', 'search.status', 'pr.status', 'pr.checks', 'review.get',
  'pr.failureReport', 'snooze.list', 'phone.folders', 'phone.alerts.get',
] as const;

export const LAB_ID = 'phone.use-anywhere';

/**
 * Off until the host records a verified passkey.
 * Pull request 963 leaves `assurance` at `none`, so the host never accepts this step.
 */
export const PASSKEY_LAB_ID = 'phone.browser-passkey';

export const COPY = {
  browserStepUp: 'Allow this on your Mac or with Face ID on your iPhone',
  guestWrite: 'A guest link can only look. It cannot change anything.',
  guestExpired: 'This guest link has expired.',
  passkeyStale: 'Confirm this browser again, then allow.',
  confirmBrowser: 'Confirm this browser',
  confirm: 'Confirm',
  fullDevice: 'Make this a full device',
  addPasskey: 'Add a passkey',
  pair: 'Pair this browser',
  pairAction: 'Pair',
  pairFailed: 'Could not pair',
  guest: 'Guest link',
  kind: 'Kind',
  guestKind: 'Guest',
  owner: 'This browser',
  ownerKind: 'Browser',
  keyHint: 'The device key stays in this browser. Pair again after a reload.',
} as const;
