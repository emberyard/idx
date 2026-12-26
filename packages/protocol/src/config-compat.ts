/**
 * IDX-746 (phone ↔ Mac compatibility, plan `docs/design/phone-v2/compat-plan.md`): what a phone and a Mac tell each other about their
 * versions, the frozen table of what past releases support (for Macs too old to answer), and the rules that decide "compatible".
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins, imports nothing.
 *
 * Wire rules (additive only): add methods, events, fields and enum values; never rename or remove one inside the support window;
 * new fields are optional; a changed meaning is a new field name. `protocol.current` is bumped only for a break that cannot be
 * additive. The phone treats unknown enum values and items per item (see `decodeLenient`), never failing a whole list.
 */

export const PHONE_COMPAT = {
  /** Unauthenticated GET: what this Mac is (version, protocol range, pairing style). No chat data, no paths. */
  infoPath: '/api/info',
  /** JSON-RPC code for "this Mac does not have that yet" (kept apart from `Forbidden`, which is policy). */
  notSupportedCode: -32030,
  /**
   * The protocol this build speaks (`current`) and the oldest peer protocol it still understands (`min`). Both are 1 today: the
   * protocol has never had a breaking change. A unit test keeps `current` equal to `PROTOCOL_VERSION`.
   */
  protocol: { current: 1, min: 1 },
  /**
   * The oldest phone app a Mac refuses (`null` = none). Raised only when a phone build is unsafe, never to force new features.
   * Compared against the app version the phone sends in `host.hello`.
   */
  phoneMin: null as string | null,
  /** The newest phone app this Mac knows of (shown as "update available" on the phone); null = not announced. */
  phoneLatest: null as string | null,
  /** How long the handshake may take before the connection is treated as dropped. */
  helloTimeoutMs: 5000,
  /** Longest app/host version string accepted from a peer (anything longer is ignored, not trusted). */
  versionMaxChars: 32,
  /**
   * Features, each with the first Mac release that has it (from the release tags, checked 31 Oct 2026: v0.1.51 first answers
   * `host.version`, 0.1.52 has phone alerts, 0.1.53 Bypass from the phone, 0.1.56 snoozed chats, 0.1.58 results and native pairing).
   * `methods` are what the feature needs: a phone does not call them on a Mac without the feature. `hello.v1` is the first release with
   * `host.hello` and `/api/info` (0.1.60).
   */
  features: [
    { id: 'chat.core', since: '0.1.51', methods: ['session.list', 'session.messages', 'session.send', 'session.interrupt', 'session.answerPermission', 'session.create'] },
    { id: 'alerts.webpush', since: '0.1.52', methods: ['phone.alerts.get', 'phone.alerts.set', 'phone.alerts.subscribe', 'phone.alerts.unsubscribe', 'phone.alerts.test'] },
    // IDX-1134: phones that do not list this never receive an fcm channel. since is after every released phone fixture (0.1.78).
    { id: 'alerts-fcm', since: '0.1.79', methods: ['phone.alerts.fcm.get', 'phone.alerts.fcm.subscribe', 'phone.alerts.fcm.unsubscribe'] },
    { id: 'bypass.phone', since: '0.1.53', methods: ['session.setMode', 'safety.get'] },
    { id: 'snooze.wake', since: '0.1.56', methods: ['snooze.list', 'snooze.wake'] },
    // Later on the phone calls snooze.set. A Mac from before this build does not list it; the phone keeps the row and says so.
    { id: 'snooze.set', since: '0.1.68', methods: ['snooze.set'] },
    { id: 'results.v1', since: '0.1.58', methods: ['session.result', 'session.results', 'session.diff'] },
    { id: 'pair.native', since: '0.1.58', methods: [] },
    { id: 'hello.v1', since: '0.1.60', methods: ['host.hello'] },
    // Usage, Labs and the Projects/Search screens arrived after 0.1.59. An older Mac must not be called; the phone answers NotSupported.
    { id: 'phone.screens', since: '0.1.60', methods: ['account.usage', 'account.models', 'phone.usage', 'labs.get', 'project.cards', 'session.search', 'search.status'] },
    // IDX-1166: the PR chip, the read-only card and Send failure to agent. An older Mac does not list these; the phone shows no PR chip and says so.
    // Edit and Remove on a queued message. An older Mac refuses the call; the phone says it could not take the message back and leaves it queued.
    { id: 'queue.edit', since: '0.1.86', methods: ['session.cancelQueued'] },
    { id: 'review.ship', since: '0.1.82', methods: ['pr.status', 'pr.checks', 'review.get', 'pr.failureReport', 'pr.sendFailure'] },
    // A chat with no project. Macs through 0.1.84 do not list this method; the phone must not call it (NotSupported, never a raw refusal).
    { id: 'quick.chat', since: '0.1.87', methods: ['session.quickStart'] },
    // IDX-1247: voice notes turned into text on the Mac. An older Mac does not list it; the phone says "update IDX on the Mac" (or uses the iPhone's own speech).
    { id: 'voice.notes', since: '0.1.89', methods: ['voice.status', 'voice.transcribe'] },
    // IDX-897: chats waiting for a usage limit to reset. An older Mac does not list it; the phone shows no waiting line.
    // IDX-1113: pictures sent from a phone and shown in its chat. An older Mac refuses `input.attachments`; the phone hides the picture button.
    { id: 'phone.attachments', since: '0.1.91', methods: ['phone.attachment.put', 'session.image'] },
    { id: 'limit.resume', since: '0.1.90', methods: ['limitResume.list'] },
    // IDX-1335: the step-up challenge for Run without asking from a phone. An older Mac does not list it; the phone keeps Bypass on the Mac.
    { id: 'bypass.stepup', since: '0.1.92', methods: ['phone.stepUp.start'] },
    // IDX-1347: the sealed home Wi-Fi path (`/v1/link`), set up only at QR pairing. An older Mac does not list it; the phone pairs plain.
    { id: 'link.v1', since: '0.1.93', methods: [] },
    // IDX-1356: the phone finds this Mac on the same Wi-Fi (Bonjour) and pairs with one tap and one click on the Mac (`/v1/find`).
    { id: 'find.v1', since: '0.1.93', methods: [] },
    // Ticket 1382: Continue on a chat a restart cut off, from the phone. An older Mac refuses it; the phone says it could not continue.
    // IDX-1592: the chat menu (Rename, Pin, Bring back). An older Mac refuses them; the phone says so and changes nothing.
    { id: 'chat.menu', since: '0.1.98', methods: ['session.rename', 'session.setPinned', 'session.unarchive'] },
    // Ticket 1819: Forget this Mac also removes the phone on the Mac. An older Mac does not list it; the phone then says only this phone was cleared.
    { id: 'phone.forgetSelf', since: '0.1.101', methods: ['phone.forgetSelf'] },
    { id: 'restart.continue', since: '0.1.94', methods: ['session.continueAfterRestart'] },
    // IDX-1530: the chat sheet asks for a fresh reading of its Claude account. An older Mac does not list it; the sheet shows the figures it has, with their age.
    { id: 'usage.fresh', since: '0.1.101', methods: ['usage.recheck'] },
    // IDX-1689: change the model of a started chat from the phone. An older Mac refuses the call; the phone shows the model as text.
    { id: 'chat.model', since: '0.1.102', methods: ['session.setModel'] },
    // Ticket 1874: `session.send` takes the sender's `clientId`, so a send repeated after a dropped socket is one message. An older Mac drops the field.
    { id: 'send.clientId', since: '0.1.102', methods: [] },
    // Ticket 1920: Resume of a paused message takes its words and pictures from the Mac's own copy. An older Mac would send the words alone.
    { id: 'paused.pictures', since: '0.1.102', methods: [] },
    // IDX-1899: a phone that lists this gets the end of long tool outputs and asks for the rest on tap. An older Mac sends whole outputs, an older phone gets them.
    { id: 'output.tail', since: '0.1.102', methods: ['session.toolOutput'] },
    // Ticket 1904: which chat works for which lead. An older Mac does not list it; every chat is then a chat of its own.
    { id: 'orchestration.links', since: '0.1.102', methods: ['orchestration.links'] },
    // ticket 1918: looking at a finished reply only clears its unread mark. An older Mac does not list it; the phone then leaves the mark.
    { id: 'attention.seen', since: '0.1.103', methods: ['attention.seen'] },
    // IDX-2057: favourite models and uncensored marks. An older Mac does not list it; the phone shows the lists without stars and says why.
    { id: 'model.picks', since: '0.1.103', methods: ['modelPicks.get', 'modelPicks.setStar', 'modelPicks.setMark'] },
  ],
  /** TestFlight's own link scheme: opens the TestFlight app (the phone's update path). */
  testflightUrl: 'itms-beta://',
  /**
   * Words (plan §4, exact copy). Phone screens: `macPairing` (the probe or the pair POST says the Mac is too old), `macOld` (connected, the
   * Mac's protocol is below the app's), `appOld` (the app is below the Mac's minimum, or the Mac is past the app's protocol). Mac rows:
   * Settings ▸ Phone, per phone. "Use in Safari" opens the Mac's own web phone app, which always matches the Mac.
   */
  copy: {
    needsFeature: (since: string): string => `Needs IDX ${since} on your Mac.`,
    notSupported: (feature: string, since: string): string => `Your Mac does not have ${feature} yet. It needs IDX ${since}.`,
    tryAgain: 'Try again',
    useInSafari: 'Use in Safari',
    openTestFlight: 'Open TestFlight',
    macPairing: {
      title: 'Update IDX on your Mac',
      body: (min: string): string => `This app needs IDX ${min} or later on your Mac. Your Mac has an older IDX. On the Mac, choose IDX ▸ Check for Updates, then scan the code again.`,
    },
    macOld: {
      title: 'Your Mac needs an update',
      body: (hostVersion: string | null): string => `IDX ${hostVersion ?? 'on your Mac'}${hostVersion ? ' on your Mac' : ''} is too old for this app. Update IDX on the Mac. Your chats are safe.`,
    },
    appOld: {
      title: 'Update this app',
      body: (hostVersion: string | null): string => `Your Mac runs ${hostVersion ? `IDX ${hostVersion}` : 'a newer IDX'}, which needs a newer IDX Remote. Update it in TestFlight.`,
    },
    /** Settings ▸ Macs on the phone. */
    macLine: (hostVersion: string, protocol: number, upToDate: boolean): string => `Mac IDX ${hostVersion} · protocol ${protocol} · ${upToDate ? 'up to date' : 'update available'}`,
    checkAgain: 'Check again',
    /** Mac Settings ▸ Phone, one notice per phone. */
    phoneOld: {
      title: 'iPhone needs an update',
      body: (appVersion: string): string => `This phone's app (${appVersion}) is older than this Mac supports. Some actions are hidden on it. Update IDX Remote in TestFlight.`,
    },
    macBehind: {
      title: 'Update IDX on this Mac',
      body: 'This phone expects a newer IDX. Some of its screens are hidden until you update.',
    },
    pairingTooOld: {
      title: 'Phone app too old',
      body: 'The phone tried to pair with an old app. Update IDX Remote in TestFlight, then scan again.',
    },
  },
} as const;

export type PhoneFeatureId = (typeof PHONE_COMPAT.features)[number]['id'];

/** `a` against `b` as dotted numbers: negative, 0 or positive. Anything that is not `n.n.n` (a suffix after `-` is ignored) reads as 0.0.0. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split('-')[0]!.split('.').slice(0, 3).map((x) => (/^\d{1,9}$/.test(x) ? Number(x) : 0));
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** True for a plain `major.minor.patch` (optionally `-suffix`) of sane length: the only version strings a peer is believed about. */
export const isVersionString = (v: unknown): v is string => typeof v === 'string' && v.length <= PHONE_COMPAT.versionMaxChars && /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]+)?$/.test(v);

/** What a Mac of this version supports, from the frozen table (used when the Mac cannot answer `host.hello`). */
export function legacyFeatures(hostVersion: string): PhoneFeatureId[] {
  return PHONE_COMPAT.features.filter((f) => compareVersions(hostVersion, f.since) >= 0).map((f) => f.id);
}

/** The feature a method needs (`undefined` = no feature: always available). */
export function featureOfMethod(method: string): (typeof PHONE_COMPAT.features)[number] | undefined {
  return PHONE_COMPAT.features.find((f) => (f.methods as readonly string[]).includes(method));
}

export interface ProtocolRange { current: number; min: number }

/** `compatible = max(minA, minB) <= min(currentA, currentB)` (plan §2 step 3). */
export const protocolsCompatible = (a: ProtocolRange, b: ProtocolRange): boolean => Math.max(a.min, b.min) <= Math.min(a.current, b.current);

/** A name kept alive for older peers, and the release after which it may go (plan rule R5). Keys are `CompatProblem.key`s (`snapshotProblems`). */
export interface Deprecation { name: string; removeAfter: string; note: string }

/**
 * Renames and removals the snapshot check lets through. Empty: nothing has been retired since phones exist. A row is added in the PR that
 * renames or removes (the old name keeps working until `removeAfter` has shipped), and the check only lets the removal through once the
 * newest recorded release is at or past `removeAfter`.
 */
export const DEPRECATIONS: readonly Deprecation[] = [];

/**
 * Output unions a later release widened on purpose. An older phone skips that one value (lenient decode); a removal of an
 * older value is still a failure. Each `key` is a `CompatProblem.key`.
 */
export const ADDITIVE_OUTPUT_UNIONS: readonly { key: string; note: string }[] = [
  { key: 'event:session.event.payload.event', note: 'Next-step chips add a next_steps chat event. An older phone skips that one event.' },
  { key: 'session.messages.result.messages[].parts[]', note: 'IDX-1166 adds review_comments and agent_note message parts. An older phone skips the part and still shows the message text.' },
];

/**
 * Tagged builds that never reached users. A phone fixture may still be recorded from the tag (the frozen feature table
 * must match what that tag's code offered), but it is not a released phone, and Install previous version must not offer it.
 * 0.1.82 was tagged and built; its regression failed and it was never published. The last version users have is 0.1.81.
 */
export const UNPUBLISHED_VERSIONS = ['0.1.82'] as const;

/**
 * IDX-1554: version numbers that were never tagged or built, so no snapshot can exist for them. The stable line went from
 * 0.1.88 (20 Nov 2026) straight to 0.1.94 (30 Nov 2026): 0.1.89 to 0.1.93 were planning numbers only.
 */
export const SKIPPED_VERSIONS = ['0.1.89', '0.1.90', '0.1.91', '0.1.92', '0.1.93'] as const;

/** True when `version` was published. An unpublished tag is not a released phone and not a rollback target. */
export const isReleasedVersion = (version: string): boolean => !(UNPUBLISHED_VERSIONS as readonly string[]).includes(version);

/** IDX-746 P2: the recorded-snapshot contract (plan §6): how many past releases are replayed, where the files live, how big a sample run is. */
export const COMPAT_CONTRACT = {
  /** How many past releases each side keeps working with ("the previous 10 releases of the other side"). */
  window: 10,
  /** The first release that recorded snapshots were built for (v0.1.50..v0.1.59 were made from their git tags). */
  firstRecorded: '0.1.50',
  /** Fixtures, relative to `packages/protocol` (one JSON file per release, named by version). */
  dir: 'fixtures/host',
  /** Most samples drawn from one schema when walking every enum value and union branch. */
  maxSamples: 40,
  /** How deep a sample or a choice count goes into nested schemas (recursive shapes stop here). */
  maxDepth: 16,
  /** `snapshotOf` format number; a fixture with another number is refused, not guessed at. */
  format: 1,
  copy: {
    problem: (key: string, message: string): string => `${key}: ${message}`,
    fix: 'Add the new name and keep the old one (list it in DEPRECATIONS with removeAfter), make new fields optional, or run `node scripts/compat/snapshot.mjs --record <version>` after a release. See docs/DEVELOPING.md "Phone and Mac compatibility".',
  },
} as const;

/** What the Mac's Settings ▸ Phone says about one phone, from the version and protocol it last reported (`null` = it never told us: no notice). */
export type PhoneAppStatus = 'ok' | 'phone-old' | 'mac-old';
export function phoneAppStatus(app: { appVersion?: string | undefined; protocol?: ProtocolRange | undefined } | null | undefined): PhoneAppStatus {
  if (!app) return 'ok';
  const { appVersion, protocol } = app;
  if (protocol && !protocolsCompatible(PHONE_COMPAT.protocol, protocol)) return protocol.current < PHONE_COMPAT.protocol.min ? 'phone-old' : 'mac-old';
  if (PHONE_COMPAT.phoneMin && isVersionString(appVersion) && compareVersions(appVersion, PHONE_COMPAT.phoneMin) < 0) return 'phone-old';
  return 'ok';
}

/** The first Mac release that has a feature (`undefined` for an unknown id). */
export const featureSince = (id: PhoneFeatureId): string => PHONE_COMPAT.features.find((f) => f.id === id)!.since;
