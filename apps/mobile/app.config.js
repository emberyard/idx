// IDX-1113: app.json is the stable iPhone app. `IDX_PHONE_VARIANT=nightly` turns the same project into "IDX Nightly":
// its own name, bundle identifier, URL scheme and Keychain (a different bundle id never shares the stable app's Keychain
// items or push registration), so both sit side by side on one iPhone. Only Nightly turns on expo-updates, pointed at the
// Nightly desktop host on the owner's Mac, with code signing: a bundle not signed by the Mac's Nightly key is refused.
// The update address, certificate and build stamp come from ~/.config/idx-nightly/phone-update (scripts/nightly-keys.mjs).
const { existsSync, readFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, relative } = require('node:path');

const NIGHTLY = {
  name: 'IDX Nightly',
  slug: 'idx-phone-nightly',
  scheme: 'idx-nightly',
  bundleId: 'dev.emberyard.idx.phone.nightly',
  keyId: 'idx-nightly',
  alg: 'rsa-v1_5-sha256',
  keyHeader: 'idx-update-key',
  keysDir: '.config/idx-nightly/phone-update',
  // IDX-1356: the one Bonjour type the Nightly app may browse (PHONE_FIND.serviceTypes.nightly; a test keeps them equal). The stable
  // app's type is in app.json, so neither app ever sees the other channel's Mac app.
  bonjourType: '_idx-nightly._tcp',
};

/** The update settings for Nightly (address, certificate). Exported for the scripts and tests. */
function nightlyUpdateSettings(env = process.env) {
  const dir = env.IDX_NIGHTLY_KEYS_DIR || join(homedir(), NIGHTLY.keysDir);
  const cfgFile = join(dir, 'config.json');
  const cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')) : {};
  const url = env.IDX_NIGHTLY_UPDATE_URL || cfg.updateUrl || null;
  const certificate = join(dir, 'certificate.pem');
  return { dir, url, certificate: existsSync(certificate) ? certificate : null };
}

/**
 * Device builds of Nightly sign the app target only (Pods targets stay unsigned) with the "IDX Nightly Dev" development
 * profile already on this Mac. Set by scripts/nightly-build.mjs --device; simulator builds never sign with a team.
 */
function withNightlySigning(config, s) {
  const { withXcodeProject } = require('expo/config-plugins');
  return withXcodeProject(config, (c) => {
    const section = c.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(section)) {
      const b = entry && typeof entry === 'object' ? entry.buildSettings : null;
      if (!b || String(b.PRODUCT_BUNDLE_IDENTIFIER ?? '').replace(/"/g, '') !== NIGHTLY.bundleId) continue;
      b.CODE_SIGN_STYLE = 'Manual';
      b.DEVELOPMENT_TEAM = s.team;
      b.CODE_SIGN_IDENTITY = '"Apple Development"';
      b['"CODE_SIGN_IDENTITY[sdk=iphoneos*]"'] = '"Apple Development"';
      b.PROVISIONING_PROFILE_SPECIFIER = `"${s.profile}"`;
    }
    return c;
  });
}

module.exports = ({ config }) => {
  if (process.env.IDX_PHONE_VARIANT !== 'nightly') {
    // Stable: expo-updates is linked but switched off, so it always runs the bundle inside the app.
    return { ...config, updates: { enabled: false } };
  }
  const u = nightlyUpdateSettings();
  const updates = u.url && u.certificate
    ? {
        enabled: true,
        url: u.url,
        // Checks are made by the app (Settings and on launch) so it can compare protocol versions first. The native side
        // still checks after a launch that crashed, to fetch a fix, and rolls back to the last good bundle.
        checkAutomatically: 'ON_ERROR_RECOVERY',
        fallbackToCacheTimeout: 0,
        // Expo resolves this against the project folder, so it must be relative.
        codeSigningCertificate: relative(__dirname, u.certificate),
        codeSigningMetadata: { keyid: NIGHTLY.keyId, alg: NIGHTLY.alg },
        // Declared so the app may set it at run time (setUpdateRequestHeadersOverride only replaces declared headers).
        requestHeaders: { [NIGHTLY.keyHeader]: 'unpaired' },
        // IDX-1682: lets the app point updates at the Mac's Tailscale address at run time (Updates.setUpdateURLAndRequestHeadersOverride).
        // Cost: with an override set, the app cannot roll back to the bundle built into it; Nightly is a dev app and the override
        // is used only away from home. A build without this cannot update away from home.
        disableAntiBrickingMeasures: true,
      }
    : { enabled: false };
  const out = {
    ...config,
    name: NIGHTLY.name,
    slug: NIGHTLY.slug,
    scheme: NIGHTLY.scheme,
    // The Nightly mark (IDX-1113 icons, #1168): 1024 px, full bleed, no alpha, so iOS masks it and it fills the tile.
    icon: '../desktop/build/icon-nightly.icon/Assets/nightly.png',
    // The native fingerprint. Scripts resolve it once and pass it in, so the binary and every bundle agree exactly.
    runtimeVersion: process.env.IDX_NIGHTLY_RUNTIME || { policy: 'fingerprint' },
    updates,
    ios: { ...config.ios, bundleIdentifier: NIGHTLY.bundleId, infoPlist: { ...config.ios?.infoPlist, NSBonjourServices: [NIGHTLY.bonjourType] } },
    android: {
      ...config.android,
      package: NIGHTLY.bundleId,
      // The Nightly mark is full bleed, so it is not an adaptive foreground: Android uses it as the plain icon.
      adaptiveIcon: undefined,
      intentFilters: (config.android?.intentFilters ?? []).map((f) => ({ ...f, data: (f.data ?? []).map((d) => ({ ...d, scheme: NIGHTLY.scheme })) })),
    },
    extra: { ...config.extra, idxVariant: 'nightly' },
  };
  const team = process.env.IDX_NIGHTLY_TEAM;
  const profile = process.env.IDX_NIGHTLY_PROFILE;
  return team && profile ? withNightlySigning(out, { team, profile }) : out;
};
module.exports.NIGHTLY = NIGHTLY;
module.exports.nightlyUpdateSettings = nightlyUpdateSettings;
