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
    { id: 'bypass.phone', since: '0.1.53', methods: ['session.setMode', 'safety.get'] },
    { id: 'snooze.wake', since: '0.1.56', methods: ['snooze.list', 'snooze.wake'] },
    { id: 'results.v1', since: '0.1.58', methods: ['session.result', 'session.results', 'session.diff'] },
    { id: 'pair.native', since: '0.1.58', methods: [] },
    { id: 'hello.v1', since: '0.1.60', methods: ['host.hello'] },
  ],
  /** Words (the update screens that use them are IDX-746 PR 2). */
  copy: {
    needsFeature: (since: string): string => `Needs IDX ${since} on your Mac.`,
    notSupported: (feature: string, since: string): string => `Your Mac does not have ${feature} yet. It needs IDX ${since}.`,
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
