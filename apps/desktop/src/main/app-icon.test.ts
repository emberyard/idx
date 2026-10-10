import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from '../../electron-builder.ts';

const iconPath = fileURLToPath(new URL('../../build/icon.icns', import.meta.url));

describe('app icon', () => {
  it('electron-builder points mac.icon at build/icon.icns', () => {
    expect(config.mac?.icon).toBe('build/icon.icns');
  });

  it('build/icon.icns exists and is a valid icns container', () => {
    const buf = readFileSync(iconPath);
    expect(buf.subarray(0, 4).toString('latin1')).toBe('icns');
    // Header length field (big-endian) must equal the file size.
    expect(buf.readUInt32BE(4)).toBe(statSync(iconPath).size);
  });
});
