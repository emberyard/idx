import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nightlySharesStableData, readBundleId, resolveDataDir, resolveHostCommand, resolveRendererEntry, shippedHostEnv } from './paths';
import { insecureSecretsAllowed } from '@idx/protocol/config';

describe('resolveHostCommand', () => {
  it('packaged: unpacked host under Electron-as-Node', () => {
    expect(resolveHostCommand({
      execPath: '/Applications/IDX.app/Contents/MacOS/IDX',
      appPath: '/Applications/IDX.app/Contents/Resources/app.asar',
      dataDir: '/data',
      env: {},
    })).toEqual({
      command: '/Applications/IDX.app/Contents/MacOS/IDX',
      args: ['/Applications/IDX.app/Contents/Resources/app.asar.unpacked/node_modules/@idx/host/dist/main.js'],
      env: { ELECTRON_RUN_AS_NODE: '1', IDX_DATA_DIR: '/data' },
    });
  });
  it('dev: the workspace dependency, still under Electron-as-Node (never a bare `node` from PATH)', () => {
    expect(resolveHostCommand({ execPath: '/x/Electron', appPath: '/repo/apps/desktop', dataDir: '/d', env: {} })).toEqual({
      command: '/x/Electron',
      args: ['/repo/apps/desktop/node_modules/@idx/host/dist/main.js'],
      env: { ELECTRON_RUN_AS_NODE: '1', IDX_DATA_DIR: '/d' },
    });
  });
  it('IDX-624 packaged: the host is told where the phone app is (Resources/phone)', () => {
    expect(resolveHostCommand({ execPath: '/A/IDX', appPath: '/A/Resources/app', dataDir: '/d', env: {}, phoneDir: '/A/Resources/phone' }).env)
      .toEqual({ ELECTRON_RUN_AS_NODE: '1', IDX_DATA_DIR: '/d', IDX_PHONE_DIR: '/A/Resources/phone' });
  });
  it('IDX_HOST_NODE overrides the runtime', () => {
    expect(resolveHostCommand({ execPath: '/x/Electron', appPath: '/repo/apps/desktop', dataDir: '/d', env: { IDX_HOST_NODE: '/usr/local/bin/node' } }))
      .toEqual({ command: '/usr/local/bin/node', args: ['/repo/apps/desktop/node_modules/@idx/host/dist/main.js'], env: { IDX_DATA_DIR: '/d' } });
  });
});

describe('resolveDataDir', () => {
  it('IDX / IDX-dev under appData; IDX_DATA_DIR wins unchanged', () => {
    expect(resolveDataDir({ appData: '/AS', flavor: 'prod', env: {} })).toBe('/AS/IDX');
    expect(resolveDataDir({ appData: '/AS', flavor: 'dev', env: {} })).toBe('/AS/IDX-dev');
    expect(resolveDataDir({ appData: '/AS', flavor: 'nightly', env: {} })).toBe('/AS/IDX-nightly');
    expect(nightlySharesStableData('/AS/IDX-nightly', '/AS/IDX')).toBe(false);
    expect(nightlySharesStableData('/AS/IDX-nightly', '/AS/IDX-dev')).toBe(false);
    expect(nightlySharesStableData('/AS/IDX-dev/nested', '/AS/IDX-dev')).toBe(true);
    expect(nightlySharesStableData('/AS/IDX-dev', '/AS/IDX-dev')).toBe(true);
    expect(nightlySharesStableData('/AS/IDX', '/AS/IDX')).toBe(true);
    expect(nightlySharesStableData('/AS/IDX/nested', '/AS/IDX')).toBe(true);
    expect(resolveDataDir({ appData: '/AS', flavor: 'prod', env: { IDX_DATA_DIR: '/tmp/x' } })).toBe('/tmp/x');
  });

  it('a symlink to the stable folder is the same database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-share-'));
    try {
      const stable = join(dir, 'IDX');
      mkdirSync(join(stable, 'nested'), { recursive: true });
      const alias = join(dir, 'alias');
      symlinkSync(stable, alias);
      expect(nightlySharesStableData(alias, stable)).toBe(true);
      expect(nightlySharesStableData(join(alias, 'nested'), stable)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('resolveRendererEntry', () => {
  it('packaged: serves resources/renderer as idx-app://app/ and loads its index.html (IDX-1336: never file://)', () => {
    expect(resolveRendererEntry({ isPackaged: true, env: {}, resourcesPath: '/R', devDefaultUrl: 'http://localhost:5733' }))
      .toEqual({ kind: 'scheme', url: 'idx-app://app/index.html', root: '/R/renderer' });
  });
  it('dev: IDX_RENDERER_URL overrides the default dev url', () => {
    expect(resolveRendererEntry({ isPackaged: false, env: { IDX_RENDERER_URL: 'http://localhost:6000' }, resourcesPath: '/R', devDefaultUrl: 'http://localhost:5733' }))
      .toEqual({ kind: 'url', url: 'http://localhost:6000' });
    expect(resolveRendererEntry({ isPackaged: false, env: {}, resourcesPath: '/R', devDefaultUrl: 'http://localhost:5733' }))
      .toEqual({ kind: 'url', url: 'http://localhost:5733' });
  });
});

describe('readBundleId (IDX-41)', () => {
  const plist = (id: string): string => `<plist><dict><key>CFBundleExecutable</key><string>IDX</string><key>CFBundleIdentifier</key>\n\t<string>${id}</string></dict></plist>`;
  it('reads CFBundleIdentifier from Contents/Info.plist next to the executable', () => {
    let asked = '';
    const id = readBundleId('/Applications/IDX Dev.app/Contents/MacOS/IDX Dev', (p) => { asked = p; return plist('dev.emberyard.idx.dev'); });
    expect(asked).toBe('/Applications/IDX Dev.app/Contents/Info.plist');
    expect(id).toBe('dev.emberyard.idx.dev');
  });
  it('is undefined when the plist is unreadable or has no id', () => {
    expect(readBundleId('/x/MacOS/y', () => { throw new Error('ENOENT'); })).toBeUndefined();
    expect(readBundleId('/x/MacOS/y', () => '<plist/>')).toBeUndefined();
  });
});

describe('shippedHostEnv (security review 22 Nov, finding 20)', () => {
  it('a packaged Stable or Nightly host is marked shipped and the test-key switch is blanked', () => {
    // Ticket 1583: it also names its channel, which is what lets the anonymous counts run (an unpackaged run names none).
    expect(shippedHostEnv({ isPackaged: true, flavor: 'prod' })).toEqual({ IDX_SHIPPED_BUILD: '1', IDX_INSECURE_SECRETS: '', IDX_SIGNALS_CHANNEL: 'stable' });
    expect(shippedHostEnv({ isPackaged: true, flavor: 'nightly' })).toEqual({ IDX_SHIPPED_BUILD: '1', IDX_INSECURE_SECRETS: '', IDX_SIGNALS_CHANNEL: 'nightly' });
  });
  it('the dev app and the package:dir IDX Dev build keep the test key for live checks', () => {
    expect(shippedHostEnv({ isPackaged: false, flavor: 'prod' })).toEqual({});
    expect(shippedHostEnv({ isPackaged: true, flavor: 'dev' })).toEqual({});
  });
  it('the host ignores IDX_INSECURE_SECRETS=1 when the launch env and the shipped env are merged the way the spawner does', () => {
    const launchEnv = { IDX_INSECURE_SECRETS: '1' };
    const merged = { ...launchEnv, ...shippedHostEnv({ isPackaged: true, flavor: 'prod' }) };
    expect(insecureSecretsAllowed(merged)).toBe(false);
    // Even a host that somehow still sees `1` refuses it once it is marked shipped.
    expect(insecureSecretsAllowed({ IDX_INSECURE_SECRETS: '1', IDX_SHIPPED_BUILD: '1' })).toBe(false);
    expect(insecureSecretsAllowed({ IDX_INSECURE_SECRETS: '1' })).toBe(true);
    expect(insecureSecretsAllowed({})).toBe(false);
  });
});
