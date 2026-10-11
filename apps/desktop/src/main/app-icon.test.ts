import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from '../../electron-builder.ts';

const iconPath = fileURLToPath(new URL('../../build/icon.icns', import.meta.url));

describe('app icon', () => {
  it('electron-builder points mac.icon at the Icon Composer bundle', () => {
    expect(config.mac?.icon).toBe('build/icon.icon');
  });

  it('build/icon.icns exists and is a valid icns container', () => {
    const buf = readFileSync(iconPath);
    expect(buf.subarray(0, 4).toString('latin1')).toBe('icns');
    // Header length field (big-endian) must equal the file size.
    expect(buf.readUInt32BE(4)).toBe(statSync(iconPath).size);
  });

  it('build/icon.icon has a manifest and every layer image it names', () => {
    const dir = fileURLToPath(new URL('../../build/icon.icon/', import.meta.url));
    const manifest = JSON.parse(readFileSync(`${dir}icon.json`, 'utf8')) as { groups: { layers: { 'image-name': string }[] }[] };
    const names = manifest.groups.flatMap((g) => g.layers.map((l) => l['image-name']));
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(statSync(`${dir}Assets/${n}`).size).toBeGreaterThan(0);
  });
});
