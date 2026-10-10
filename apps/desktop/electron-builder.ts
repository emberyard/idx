import type { Configuration } from 'electron-builder';
// Relative source import: electron-builder loads this file with jiti, before any workspace build.
import { APP_ID, PRODUCT_NAME } from '../../packages/protocol/src/config.ts';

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
  // The host is spawned as a separate Electron-as-Node process and loads ESM with plain Node resolution,
  // which cannot read inside app.asar. Everything it may import must be a real file, so the whole
  // node_modules tree is unpacked (the adapters, protocol, ws, zod, natives, ...).
  asarUnpack: ['node_modules/**', '**/*.node'],
  npmRebuild: true,
  nodeGypRebuild: false,
  // Never flip the runAsNode fuse: the host relies on ELECTRON_RUN_AS_NODE.
  // Source repo is private; installed apps read updates from the public releases repo.
  publish: { provider: 'github', owner: 'emberyard', repo: 'idx-releases', releaseType: 'release' },
  mac: {
    category: 'public.app-category.developer-tools',
    // AI-generated icon (IDX-16); placeholder = candidate A until Rahul picks from the contact sheet.
    icon: 'build/icon.icns',
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: true,
    hardenedRuntime: true,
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
