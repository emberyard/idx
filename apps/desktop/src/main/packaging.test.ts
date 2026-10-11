import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DMG_LAYOUT } from '@idx/protocol/config';
import { colors } from '@idx/tokens';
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

describe('packaging: branded DMG window (IDX-50)', () => {
  const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  /** Width/height from a PNG's IHDR chunk. */
  const pngSize = (file: string) => {
    const b = readFileSync(join(desktop, file));
    expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  };

  it('uses the IDX background, not dmg-builder\'s grey-arrow default', () => {
    expect(config.dmg?.background).toBe(DMG_LAYOUT.background);
    expect(config.dmg?.backgroundColor).toBeUndefined();
    expect(config.dmg?.iconSize).toBe(DMG_LAYOUT.iconSize);
  });

  it('ships a retina pair: background@2x.png sits next to background.png at exactly twice the size', () => {
    expect(DMG_LAYOUT.backgroundRetina).toBe(DMG_LAYOUT.background.replace(/\.png$/, '@2x.png'));
    expect(pngSize(DMG_LAYOUT.background)).toEqual(DMG_LAYOUT.window);
    expect(pngSize(DMG_LAYOUT.backgroundRetina)).toEqual({ width: DMG_LAYOUT.window.width * 2, height: DMG_LAYOUT.window.height * 2 });
  });

  it('places the app and the Applications link on the art\'s slots, inside the window', () => {
    const [appItem, link] = config.dmg?.contents ?? [];
    expect(appItem).toEqual({ x: DMG_LAYOUT.app.x, y: DMG_LAYOUT.app.y });
    expect(link).toMatchObject({ x: DMG_LAYOUT.applications.x, y: DMG_LAYOUT.applications.y, type: 'link', path: '/Applications' });
    for (const p of [DMG_LAYOUT.app, DMG_LAYOUT.applications]) {
      expect(p.x - DMG_LAYOUT.iconSize / 2).toBeGreaterThan(0);
      expect(p.x + DMG_LAYOUT.iconSize / 2).toBeLessThan(DMG_LAYOUT.window.width);
      expect(p.y + DMG_LAYOUT.iconSize / 2).toBeLessThan(DMG_LAYOUT.window.height);
    }
  });

  it('draws the art from design tokens (no literal hex colours) and keeps the IDX glyph', async () => {
    const { backgroundHtml } = await import('../../scripts/dmg-background.ts');
    for (const scale of [1, 2] as const) {
      const html = backgroundHtml('data:image/png;base64,AA==', scale);
      expect(html).toContain(`zoom: ${scale}`);
      expect(html).toContain('data:image/png;base64,AA==');
      expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(html).toContain(colors.dark.background);
    }
  });
});
