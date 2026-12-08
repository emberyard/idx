/**
 * IDX-1113 (phone half): the IDX Nightly iPhone app and its over-the-air JavaScript updates.
 *
 * The Nightly desktop host on the owner's Mac serves the newest phone bundle (built in the same Nightly step as the
 * desktop app) over the expo-updates protocol 1, only to paired phones, never on a public interface. A bundle carries the
 * protocol version it speaks; the host serves only bundles it speaks, and the phone checks again before it downloads.
 * Native code changes get a new runtime version (expo fingerprint), so an update never lands on a binary it cannot run.
 */
export const PHONE_UPDATES = {
  /** Set by the Nightly desktop app on its host process only (the channel folder). A prod or dev host never serves updates. */
  env: 'IDX_NIGHTLY_PHONE_DIR',
  /** Sub-folder of the channel folder: one folder per dev sha, each with `bundleManifest`. */
  phoneDir: 'phone',
  bundleManifest: 'bundle-manifest.json',
  /** Nightly bundles kept per runtime version (the newest first); older folders are removed by the bundle script. */
  keep: 5,
  /** Gateway routes on the Nightly host. */
  routePrefix: '/nightly/phone/',
  manifestPath: '/nightly/phone/manifest',
  assetsPath: '/nightly/phone/assets/',
  /**
   * The phone proves it is paired with the SHA-256 (hex) of its device token: the value the host already stores. expo-updates
   * keeps its request headers outside the Keychain, so it gets a key that can only read the bundle, never the token itself.
   */
  keyHeader: 'idx-update-key',
  /** The Nightly host's phone port, so it can listen beside the stable app's (PHONE_REMOTE.defaultPort). A saved port wins. */
  nightlyPort: 47625,
  /** Under the home folder: the signing key, its certificate (built into the Nightly app) and the baked update address. */
  keysDir: '.config/idx-nightly/phone-update',
  privateKey: 'private-key.pem',
  certificate: 'certificate.pem',
  configFile: 'config.json',
  /** expo-updates code signing: the key id in `expo-signature` and in the app's codeSigningMetadata. */
  keyId: 'idx-nightly',
  alg: 'rsa-v1_5-sha256',
  /** The phone app variant. */
  nightly: {
    name: 'IDX Nightly',
    bundleId: 'dev.emberyard.idx.phone.nightly',
    scheme: 'idx-nightly',
    slug: 'idx-phone-nightly',
  },
  /** HTTP statuses the update routes use beyond PHONE_REMOTE.http. */
  http: { notAcceptable: 406, tooLarge: 413 },
  /** Random bytes in a multipart boundary. */
  boundaryBytes: 12,
  /** Bundle size limit the host will serve (bytes): a phone bundle is a few MB. */
  maxAssetBytes: 64 * 1024 * 1024,
  words: {
    section: 'Nightly',
    line: (short: string, built: string) => `Nightly · ${short} · ${built}`,
    what: 'The newest dev build of the iPhone app. It updates from your Mac many times a day and may break.',
    check: 'Check for updates',
    checking: 'Checking your Mac…',
    downloading: 'Downloading the update…',
    upToDate: 'Up to date',
    ready: 'Update ready. It starts the next time you open Nightly.',
    reopenNow: 'Restart Nightly now',
    unreachable: 'Your Mac did not answer. Nightly checks again when it is back.',
    notPaired: 'Pair with your Mac first.',
    /** IDX-1682: this build cannot change its update address, so away from home it cannot update until a newer build is installed once. */
    needsBuild: 'To update away from home, install the newest IDX Nightly build once (TestFlight or cable). Updates keep working on home Wi-Fi.',
    refused: (phone: number, mac: string) => `The newest update speaks version ${phone}, which your Mac (${mac}) does not. Update the Mac first.`,
    rolledBack: (short: string) => `The last update did not start, so Nightly went back to ${short}.`,
    changesLabel: 'What changed',
    noChanges: 'No list of changes for this update.',
    builtIn: 'built into the app',
  },
} as const;

/** What the bundle script writes next to the files (`bundleManifest`). Plain data; no secrets. */
export interface PhoneBundleManifest {
  schema: 1;
  /** A UUID made from the bundle's hash, so the same bundle always has the same id. */
  id: string;
  sha: string;
  short: string;
  builtAt: string;
  protocolVersion: number;
  runtimeVersion: string;
  changes: Array<{ number: number; title: string }>;
  launchAsset: PhoneBundleAsset;
  assets: PhoneBundleAsset[];
}
export interface PhoneBundleAsset {
  /** Path inside the bundle folder (forward slashes). */
  file: string;
  /** Base64url SHA-256 of the file (expo-updates protocol). */
  hash: string;
  key: string;
  contentType: string;
  fileExtension?: string;
}

/** `manifest.extra.idx` of a served update: what the phone shows and checks before it downloads. */
export interface PhoneUpdateExtra {
  sha: string;
  short: string;
  builtAt: string;
  protocolVersion: number;
  changes: Array<{ number: number; title: string }>;
}

/** The newest bundle a host may serve: same runtime, a protocol it speaks; newest `builtAt` first. Pure (tested). */
export function pickPhoneBundle(list: readonly PhoneBundleManifest[], runtimeVersion: string, protocol: { current: number; min: number }): PhoneBundleManifest | null {
  return [...list]
    .filter((b) => b.runtimeVersion === runtimeVersion && b.protocolVersion >= protocol.min && b.protocolVersion <= protocol.current)
    .sort((a, b) => Date.parse(b.builtAt) - Date.parse(a.builtAt))[0] ?? null;
}

/** "Nightly · 1a2b3c4d5 · 21 Nov 06:40": the build line in Settings. `at` is an ISO time. */
export function nightlyPhoneLine(short: string, at: string, locale?: string): string {
  const d = new Date(at);
  const built = Number.isNaN(d.getTime()) ? at : `${d.toLocaleDateString(locale ?? 'en-GB', { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString(locale ?? 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  return PHONE_UPDATES.words.line(short, built);
}

/**
 * IDX-1682: where a phone asks for updates when it reaches its Mac over Tailscale or an away address: that address's own
 * `/nightly/phone/manifest`. Only https qualifies (the baked home address is plain http to `<mac>.local`, which iOS allows only on the local network).
 * Anything else is null: the phone keeps the address built into the app.
 */
export function phoneUpdateUrl(origin: string): string | null {
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' && u.pathname === '/' && !u.search && !u.hash && !u.username ? `${u.origin}${PHONE_UPDATES.manifestPath}` : null;
  } catch {
    return null;
  }
}
