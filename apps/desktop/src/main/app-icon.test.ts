import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config, { builderConfig } from '../../electron-builder.ts';
import { APP_ID, PRODUCT_NAME, buildFlavorFromEnv } from '@idx/protocol/config';
import { APP_ICON } from '@idx/protocol/config-desktop';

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

describe('build flavour identity (IDX-41)', () => {
  const prod = builderConfig('prod');
  const dev = builderConfig('dev');

  it('prod is exactly IDX / dev.emberyard.idx / the IDX-16 icon, with an update feed', () => {
    expect(prod.productName).toBe(PRODUCT_NAME);
    expect(prod.appId).toBe(APP_ID);
    expect(prod.mac?.icon).toBe('build/icon.icon');
    expect(prod.publish).toMatchObject({ provider: 'github', repo: 'idx-releases' });
  });

  it('nightly is "IDX Nightly", a separate id, the non-prod icon, and the nightly prerelease channel (IDX-1113)', () => {
    const nightly = builderConfig('nightly');
    expect(nightly.productName).toBe(`${PRODUCT_NAME} Nightly`);
    expect(nightly.appId).toBe(`${APP_ID}.nightly`);
    expect(nightly.mac?.icon).toBe(APP_ICON.nightly.bundle);
    expect(nightly.mac?.icon).not.toBe(APP_ICON.prod.bundle);
    expect(nightly.publish).toMatchObject({ provider: 'github', releaseType: 'prerelease', channel: 'nightly' });
    expect(JSON.stringify(prod.publish)).not.toContain('nightly');
  });

  it('nightly has its own icon: bundle, icns, Dock png and iPhone master exist and differ from prod and dev (IDX-1259)', () => {
    const at = (p: string): string => fileURLToPath(new URL(`../../${p}`, import.meta.url));
    for (const k of ['bundle', 'icns', 'dockPng'] as const) {
      expect(APP_ICON.nightly[k]).not.toBe(APP_ICON.dev[k]);
      expect(APP_ICON.nightly[k]).toContain('nightly');
    }
    expect(APP_ICON.nightly.bundle).not.toBe(APP_ICON.prod.bundle);
    const icns = readFileSync(at(APP_ICON.nightly.icns));
    expect(icns.subarray(0, 4).toString('latin1')).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    expect(icns.equals(readFileSync(at(APP_ICON.prod.icns)))).toBe(false);
    expect(icns.equals(readFileSync(at(APP_ICON.dev.icns)))).toBe(false);
    expect(readFileSync(at(APP_ICON.nightly.dockPng)).subarray(1, 4).toString('latin1')).toBe('PNG');
    const manifest = JSON.parse(readFileSync(at(`${APP_ICON.nightly.bundle}/icon.json`), 'utf8')) as { groups: { layers: { 'image-name': string }[] }[] };
    const names = manifest.groups.flatMap((g) => g.layers.map((l) => l['image-name']));
    // IDX-1712: the Dock icon is now layered art (followers + lead); Assets/nightly.png stays only as the iPhone master below.
    expect(names.sort()).toEqual(['followers.svg', 'lead.svg']);
    // iPhone icon: a 1024 square PNG with no alpha channel (IHDR colour type 2 = RGB), i.e. no transparency for the App Store.
    const ios = readFileSync(at(APP_ICON.nightly.iosIcon));
    expect(ios.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect([ios.readUInt32BE(16), ios.readUInt32BE(20)]).toEqual([1024, 1024]);
    expect(ios[25]).toBe(2);
    expect(at(APP_ICON.nightly.iosIcon)).toBe(at(`${APP_ICON.nightly.bundle}/Assets/nightly.png`));
  });

  it('dev is "IDX Dev", <id>.dev, the DEV-badged icon, and has no update feed', () => {
    expect(dev.productName).toBe(`${PRODUCT_NAME} Dev`);
    expect(dev.appId).toBe(`${APP_ID}.dev`);
    expect(dev.mac?.icon).toBe(APP_ICON.dev.bundle);
    expect(dev.publish).toBeNull();
  });

  it('no prod build can pick up the dev icon or the dev id', () => {
    const prodJson = JSON.stringify({ ...prod, afterPack: undefined });
    expect(prodJson).not.toContain('icon-dev');
    expect(prodJson).not.toContain(`${APP_ID}.dev`);
    expect(prodJson).not.toContain(`${PRODUCT_NAME} Dev`);
    // The default export (what electron-builder loads) is prod unless the env names exactly `dev`.
    expect(buildFlavorFromEnv({})).toBe('prod');
    expect(buildFlavorFromEnv({ IDX_BUILD_FLAVOR: 'prod' })).toBe('prod');
    expect(buildFlavorFromEnv({ IDX_BUILD_FLAVOR: 'DEV' })).toBe('prod');
    expect(buildFlavorFromEnv({ IDX_BUILD_FLAVOR: 'dev' })).toBe('dev');
    if (process.env.IDX_BUILD_FLAVOR !== 'dev') expect(config.appId).toBe(APP_ID);
  });

  it('the package scripts pin the flavour: release is prod, the unsigned dir build is dev', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['package:release']).toContain('IDX_BUILD_FLAVOR=prod electron-builder');
    expect(pkg.scripts['package:release']).not.toContain('IDX_BUILD_FLAVOR=dev');
    expect(pkg.scripts['package:dir']).toContain('IDX_BUILD_FLAVOR=dev');
    expect(pkg.scripts['package:nightly']).toContain('IDX_BUILD_FLAVOR=nightly');
    expect(pkg.scripts['package:nightly']).toContain('--publish never');
  });

  it('the dev icon bundle, icns fallback and Dock png exist, and differ from prod', () => {
    const at = (p: string): string => fileURLToPath(new URL(`../../${p}`, import.meta.url));
    const icns = readFileSync(at(APP_ICON.dev.icns));
    expect(icns.subarray(0, 4).toString('latin1')).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    expect(readFileSync(at(APP_ICON.dev.dockPng)).subarray(1, 4).toString('latin1')).toBe('PNG');
    const manifest = JSON.parse(readFileSync(at(`${APP_ICON.dev.bundle}/icon.json`), 'utf8')) as { groups: { layers: { 'image-name': string }[] }[] };
    const names = manifest.groups.flatMap((g) => g.layers.map((l) => l['image-name']));
    // IDX-1712: the Dev icon is the graphite Flock art, no DEV band layer any more.
    expect(names.sort()).toEqual(['followers.svg', 'lead.svg']);
    for (const n of names) expect(statSync(at(`${APP_ICON.dev.bundle}/Assets/${n}`)).size).toBeGreaterThan(0);
    expect(icns.equals(readFileSync(at(APP_ICON.prod.icns)))).toBe(false);
  });
});
