import type { Configuration } from 'electron-builder';
// Relative source import: electron-builder loads this file with jiti, before any workspace build.
import { APP_ID, PRODUCT_NAME } from '../../packages/protocol/src/config.ts';
import { copyRuntimeLicences } from './scripts/after-pack.ts';

/**
 * Packaging config. Product name and app id come from @idx/protocol config (single source).
 * No signing identity here: CI signs via CSC_LINK / CSC_KEY_PASSWORD (or CSC_NAME); local
 * `package:dir` disables discovery so it never signs with a keychain identity on a dev Mac.
 */
const config: Configuration = {
  appId: APP_ID,
  productName: PRODUCT_NAME,
  directories: { buildResources: 'build', output: 'release' },
  files: ['out/**', 'package.json'],
  extraResources: [{ from: '../renderer/dist', to: 'renderer', filter: ['**/*'] }],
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
  // Never flip the runAsNode fuse: the host relies on ELECTRON_RUN_AS_NODE.
  // Source repo is private; installed apps read updates from the public releases repo.
  publish: { provider: 'github', owner: 'emberyard', repo: 'idx-releases', releaseType: 'release' },
  mac: {
    category: 'public.app-category.developer-tools',
    // IDX-16 icon (candidate C) as an Icon Composer bundle: macOS 26+ gets a native Assets.car (no grey
    // legacy frame), older macOS gets the icon.icns electron-builder generates from the same bundle.
    icon: 'build/icon.icon',
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: true,
    hardenedRuntime: true,
    // IDX-30: notification buttons (Allow once / Open) need the alert style (and a signed app) on macOS.
    extendInfo: { NSUserNotificationAlertStyle: 'alert' },
    gatekeeperAssess: false,
    target: [
      { target: 'dmg', arch: ['arm64'] },
      { target: 'zip', arch: ['arm64'] },
    ],
  },
  dmg: {
    artifactName: '${productName}-${version}-${arch}.${ext}',
    contents: [
      { x: 130, y: 220 },
      { x: 410, y: 220, type: 'link', path: '/Applications' },
    ],
  },
};

export default config;
