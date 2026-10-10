import { describe, expect, it } from 'vitest';
import { resolveDataDir, resolveHostCommand, resolveRendererEntry } from './paths';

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
  it('IDX_HOST_NODE overrides the runtime', () => {
    expect(resolveHostCommand({ execPath: '/x/Electron', appPath: '/repo/apps/desktop', dataDir: '/d', env: { IDX_HOST_NODE: '/usr/local/bin/node' } }))
      .toEqual({ command: '/usr/local/bin/node', args: ['/repo/apps/desktop/node_modules/@idx/host/dist/main.js'], env: { IDX_DATA_DIR: '/d' } });
  });
});

describe('resolveDataDir', () => {
  it('IDX / IDX-dev under appData; IDX_DATA_DIR wins unchanged', () => {
    expect(resolveDataDir({ appData: '/AS', isPackaged: true, env: {} })).toBe('/AS/IDX');
    expect(resolveDataDir({ appData: '/AS', isPackaged: false, env: {} })).toBe('/AS/IDX-dev');
    expect(resolveDataDir({ appData: '/AS', isPackaged: true, env: { IDX_DATA_DIR: '/tmp/x' } })).toBe('/tmp/x');
  });
});

describe('resolveRendererEntry', () => {
  it('packaged: loads resources/renderer/index.html', () => {
    expect(resolveRendererEntry({ isPackaged: true, env: {}, resourcesPath: '/R', devDefaultUrl: 'http://localhost:5733' }))
      .toEqual({ kind: 'file', path: '/R/renderer/index.html' });
  });
  it('dev: IDX_RENDERER_URL overrides the default dev url', () => {
    expect(resolveRendererEntry({ isPackaged: false, env: { IDX_RENDERER_URL: 'http://localhost:6000' }, resourcesPath: '/R', devDefaultUrl: 'http://localhost:5733' }))
      .toEqual({ kind: 'url', url: 'http://localhost:6000' });
    expect(resolveRendererEntry({ isPackaged: false, env: {}, resourcesPath: '/R', devDefaultUrl: 'http://localhost:5733' }))
      .toEqual({ kind: 'url', url: 'http://localhost:5733' });
  });
});
