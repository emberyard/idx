import { describe, expect, it } from 'vitest';
import config from '../../electron-builder.ts';
import { resolveHostCommand } from './paths';

describe('packaging: no asar archive', () => {
  // node-pty rewrites its spawn-helper path 'app.asar' → 'app.asar.unpacked'. Loaded from an already
  // unpacked tree that became 'app.asar.unpacked.unpacked/…' and every PTY failed (posix_spawnp failed).
  it('electron-builder ships a plain app dir (asar: false), so no path ever contains app.asar', () => {
    expect(config.asar).toBe(false);
    expect(config.asarUnpack).toBeUndefined();
  });

  it('the packaged host entry resolves inside Resources/app', () => {
    expect(resolveHostCommand({
      execPath: '/Applications/IDX.app/Contents/MacOS/IDX',
      appPath: '/Applications/IDX.app/Contents/Resources/app',
      dataDir: '/data',
      env: {},
    }).args).toEqual(['/Applications/IDX.app/Contents/Resources/app/node_modules/@idx/host/dist/main.js']);
  });
});

describe('packaging: notification actions (IDX-30)', () => {
  it('asks macOS for alert-style notifications so Allow once / Open buttons can show', () => {
    expect(config.mac?.extendInfo).toMatchObject({ NSUserNotificationAlertStyle: 'alert' });
  });
});

describe('packaging: runtime licences (IDX-33)', () => {
  it('copies Electron\'s Chromium + Node.js notices into the app after packing', async () => {
    const { copyRuntimeLicences } = await import('../../scripts/after-pack.ts');
    expect(config.afterPack).toBe(copyRuntimeLicences);
  });
});

describe('packaging: Info.plist strings the user sees (IDX-41)', () => {
  it('replaces Electron\'s generic permission prompts and the "Copyright © IDX" placeholder', () => {
    const info = config.mac?.extendInfo as Record<string, string>;
    for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSAudioCaptureUsageDescription', 'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription']) {
      expect(info[key]).toMatch(/built-in browser/);
      expect(info[key]).not.toMatch(/^This app needs access/);
    }
    expect(config.copyright).toMatch(/emberyard/);
  });
});

describe('packaging: DMG (IDX-41)', () => {
  it('mounts as the product name and keeps the drag-to-Applications link', () => {
    expect(config.dmg?.title).toBe('${productName}');
    expect(config.dmg?.contents).toContainEqual(expect.objectContaining({ type: 'link', path: '/Applications' }));
  });
});
