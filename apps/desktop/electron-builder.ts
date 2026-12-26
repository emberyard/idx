import type { Configuration } from 'electron-builder';
// Relative source import: electron-builder loads this file with jiti, before any workspace build.
import { type BuildFlavor, DMG_LAYOUT, appIdentity, buildFlavorFromEnv } from '../../packages/protocol/src/config.ts';
import { APP_ICON, MAC_BUNDLE_INFO } from '../../packages/protocol/src/config-desktop.ts';
import { copyRuntimeLicences } from './scripts/after-pack.ts';

/**
 * Packaging config. Product name, app id and icon come from @idx/protocol config (single source), per build flavour
 * (IDX-41): `package:release` is prod (IDX, dev.emberyard.idx, the IDX-16 icon); `package:dir` is "IDX Dev"
 * (`.dev` id, DEV-badged icon), so a local unsigned build can never pass for, or share data with, the signed app.
 * No signing identity here: CI signs via CSC_LINK / CSC_KEY_PASSWORD (or CSC_NAME); local
 * `package:dir` disables discovery so it never signs with a keychain identity on a dev Mac.
 */
/** Native addons to keep. macOS drops Linux and Windows prebuilds. A Linux or Windows package keeps its own. */
export function packageExcludesFor(platform: 'darwin' | 'linux' | 'win32'): readonly string[] {
  if (platform === 'darwin') return PACKAGE_EXCLUDES;
  const drop = platform === 'linux'
    ? { sqlite: '{linux,linuxmusl,win32}', pty: '{linux,win32}', keepSqlite: '{darwin,win32}', keepPty: '{darwin,win32}' }
    : { sqlite: '{linux,linuxmusl,win32}', pty: '{linux,win32}', keepSqlite: '{darwin,linux,linuxmusl}', keepPty: '{darwin,linux}' };
  return PACKAGE_EXCLUDES.map((p) => p.includes(drop.sqlite) ? p.replace(drop.sqlite, drop.keepSqlite) : p.includes(drop.pty) ? p.replace(drop.pty, drop.keepPty) : p);
}

export function builderConfig(flavor: BuildFlavor, platform: 'darwin' | 'linux' | 'win32' = 'darwin'): Configuration {
  const id = appIdentity(flavor);
  return {
    appId: id.appId,
    productName: id.productName,
    copyright: MAC_BUNDLE_INFO.copyright,
    directories: { buildResources: 'build', output: 'release' },
    files: ['out/**', 'package.json', ...packageExcludesFor(platform)],
    extraResources: [{ from: '../renderer/dist', to: 'renderer', filter: ['**/*'] }, { from: '../phone/dist', to: 'phone', filter: ['**/*'] }, { from: '../../packages/protocol/rules', to: 'rules', filter: ['*.md'] }],
    // No asar archive: the app ships as a plain Resources/app dir. The host is spawned as a separate
    // Electron-as-Node process with plain Node ESM resolution, so every file it imports must be real anyway
    // (the whole node_modules tree was unpacked before). And node-pty rewrites its spawn-helper path
    // 'app.asar' → 'app.asar.unpacked', which broke every terminal when loaded from app.asar.unpacked
    // ('app.asar.unpacked.unpacked/…/spawn-helper' → posix_spawnp failed). Tested in packaging.test.ts.
    asar: false,
    npmRebuild: true,
    // IDX-33: Electron's Chromium + Node.js notices, which electron-builder leaves out on macOS.
    afterPack: copyRuntimeLicences,
    nodeGypRebuild: false,
    // IDX-1336 (security review 22 Nov, findings 3 and 8): Electron fuses, flipped at package time and then signed.
    // - grantFileProtocolExtraPrivileges off: the app window loads its UI from idx-app:// (main/app-scheme) and browser-panel pages
    //   from idx-page://, so no file:// page may fetch other files, use service workers or reach file:// child frames.
    // - enableNodeOptionsEnvironmentVariable / enableNodeCliInspectArguments off: NODE_OPTIONS, NODE_EXTRA_CA_CERTS, --inspect and
    //   SIGUSR1 no longer load code into, or open a debugger on, the signed app. Live checks run the unpackaged dev app, never these.
    // - runAsNode stays ON: the host (main/paths.ts resolveHostCommand), the CLI bridge (host cli-bridge/command.ts) and the Nightly
    //   updater script (main/nightly/channel.ts) all run this binary with ELECTRON_RUN_AS_NODE=1. Turning it off needs a separate
    //   signed Node helper for those three (finding 8).
    // A local `package:dir` build is not signed afterwards, and flipping fuses breaks the binary's linker signature (macOS then kills
    // it at launch), so the dev flavour is re-signed ad hoc right after the flip. Signed builds get their real signature next.
    electronFuses: flavor === 'dev' ? { ...FUSES, resetAdHocDarwinSignature: true } : FUSES,
    // Source repo is private; installed apps read updates from the public releases repo. A dev build gets no feed
    // (no app-update.yml) so it can never update itself into the prod app.
    // Nightly publishes as a prerelease on the `nightly` channel. Prod stays `release` with no channel override
    // (electron-updater's default `latest`), so a stable app never offers a nightly build.
    publish: flavor === 'dev' ? null : flavor === 'nightly'
      ? { provider: 'github', owner: 'emberyard', repo: 'idx-releases', releaseType: 'prerelease', channel: 'nightly' }
      : { provider: 'github', owner: 'emberyard', repo: 'idx-releases', releaseType: 'release' },
    mac: {
      category: 'public.app-category.developer-tools',
      // IDX-16 icon (candidate C) as an Icon Composer bundle: macOS 26+ gets a native Assets.car (no grey
      // legacy frame), older macOS gets the icon.icns electron-builder generates from the same bundle.
      icon: APP_ICON[flavor].bundle,
      entitlements: 'build/entitlements.mac.plist',
      entitlementsInherit: 'build/entitlements.mac.plist',
      notarize: true,
      hardenedRuntime: true,
      // IDX-1898: data files are not signed one by one. The signer treats every binary-looking file as code and asks Apple's time server for
      // each; Chromium's 220 language packs alone took minutes of every build. The bundle's own signature still seals each of these files.
      signIgnore: ['\\.(pak|png|jpe?g|gif|webp|icns|ico|car|nib|woff2?|ttf|otf|gz)$'],
      // IDX-30: notification buttons (Allow once / Open) need the alert style (and a signed app) on macOS.
      extendInfo: { NSUserNotificationAlertStyle: 'alert', ...MAC_BUNDLE_INFO.usage, CFBundleDocumentTypes: MAC_BUNDLE_INFO.documentTypes },
      // ticket 1553: macOS 13 or newer, Apple Silicon only. macOS itself then refuses an older system with its own plain message.
      minimumSystemVersion: '13.0',
      gatekeeperAssess: false,
      target: [
        { target: 'dmg', arch: ['arm64'] },
        { target: 'zip', arch: ['arm64'] },
      ],
    },
    linux: {
      // Config only. Publishing a Linux build is a later step. AppImage, deb and rpm are the electron-updater targets.
      target: [
        { target: 'AppImage', arch: ['x64', 'arm64'] },
        { target: 'deb', arch: ['x64', 'arm64'] },
        { target: 'rpm', arch: ['x64'] },
      ],
      category: 'Development',
      artifactName: '${productName}-${version}-${arch}.${ext}',
    },
    win: {
      // Config only. NSIS is what electron-updater can install. The zip is the unsigned archive.
      target: [
        { target: 'nsis', arch: ['x64', 'arm64'] },
        { target: 'zip', arch: ['x64', 'arm64'] },
      ],
      artifactName: '${productName}-${version}-${arch}.${ext}',
    },
    dmg: {
      // Sign the DMG container with the Developer ID identity (electron-builder runs `codesign` on it before the
      // blockmap is written). The workflow then notarizes + staples it (scripts/finalize-dmg.ts), see release.yml.
      sign: true,
      // IDX-41: the mounted volume reads "IDX", not "IDX 0.1.0-arm64".
      title: '${productName}',
      artifactName: '${productName}-${version}-${arch}.${ext}',
      // IDX-50: branded window. dmg-builder finds `background@2x.png` next to `background.png` and merges the pair into
      // a HiDPI tiff (tiffutil -cathidpicheck); the window takes the 1x image's size. Regenerate with `pnpm dmg:background`.
      background: DMG_LAYOUT.background,
      iconSize: DMG_LAYOUT.iconSize,
      iconTextSize: DMG_LAYOUT.iconTextSize,
      contents: [
        { x: DMG_LAYOUT.app.x, y: DMG_LAYOUT.app.y },
        { x: DMG_LAYOUT.applications.x, y: DMG_LAYOUT.applications.y, type: 'link', path: '/Applications' },
      ],
    },
  };
}

/**
 * Production node_modules that the app never loads (open item from 11 Oct: ~609 MB bundle). Each one is checked in
 * packaging.test.ts against the packaged app:
 * - the Agent SDK's bundled `claude` binary (~240 MB): IDX always passes `pathToClaudeCodeExecutable` (the user's
 *   installed CLI, IDX-46), and the SDK only resolves its platform package when that option is missing;
 * - `@anthropic-ai/sdk` TypeScript sources (its compiled .js/.mjs stay);
 * - better-sqlite3 / node-pty sources and the prebuilt addons for other platforms (they load `<platform>-<arch>`);
 * - source maps and type declarations inside node_modules (licence files stay).
 * node-pty stays a plain folder (asar off) so its spawn-helper keeps working.
 */
export const PACKAGE_EXCLUDES: readonly string[] = [
  '!**/node_modules/@anthropic-ai/claude-agent-sdk-*/**',
  '!**/node_modules/@anthropic-ai/sdk/src/**',
  '!**/node_modules/better-sqlite3/{deps,src}/**',
  '!**/node_modules/better-sqlite3/prebuilds/{linux,linuxmusl,win32}-*',
  '!**/node_modules/node-pty/{deps,src,scripts}/**',
  '!**/node_modules/node-pty/prebuilds/{linux,win32}-*/**',
  '!**/node_modules/**/*.{map,d.ts,d.mts,d.cts}',
];

/** IDX-1336: the fuse settings every packaged build gets (checked in packaging.test.ts). */
export const FUSES = {
  runAsNode: true,
  grantFileProtocolExtraPrivileges: false,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
} as const;

/** Flavour from IDX_BUILD_FLAVOR (set by the package scripts); unset or anything but `dev` is prod. */
export default builderConfig(buildFlavorFromEnv(process.env));
