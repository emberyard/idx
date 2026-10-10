import { describe, expect, it } from 'vitest';
import { resolveHostCommand, resolveRendererEntry } from './paths';

describe('resolveHostCommand', () => {
  it('packaged: runs the unpacked host under Electron-as-Node', () => {
    const cmd = resolveHostCommand({
      isPackaged: true,
      execPath: '/Applications/IDX.app/Contents/MacOS/IDX',
      appPath: '/Applications/IDX.app/Contents/Resources/app.asar',
      devHostEntry: '/unused',
      dataDir: '/data',
    });
    expect(cmd).toEqual({
      command: '/Applications/IDX.app/Contents/MacOS/IDX',
      args: ['/Applications/IDX.app/Contents/Resources/app.asar.unpacked/node_modules/@idx/host/dist/main.js'],
      env: { ELECTRON_RUN_AS_NODE: '1', IDX_DATA_DIR: '/data' },
    });
  });

  it('dev: runs the workspace host build with system node', () => {
    const cmd = resolveHostCommand({
      isPackaged: false,
      execPath: '/x/electron',
      appPath: '/repo/apps/desktop',
      devHostEntry: '/repo/apps/host/dist/main.js',
      dataDir: '/data-dev',
    });
    expect(cmd).toEqual({ command: 'node', args: ['/repo/apps/host/dist/main.js'], env: { IDX_DATA_DIR: '/data-dev' } });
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
