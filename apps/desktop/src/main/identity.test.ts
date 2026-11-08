import { describe, expect, it } from 'vitest';
import { APP_ID, PRODUCT_NAME } from '@idx/protocol/config';
import { APP_ICON } from '@idx/protocol/config-desktop';
import { notificationCopy, dockEntries } from './attention/attention';
import { runtimeIdentity } from './identity';
import { buildWindowOptions } from './windows/window-options';

const DEV_MARKERS = [`${PRODUCT_NAME} Dev`, ' Dev', 'icon-dev', `${APP_ID}.dev`, 'Electron'];

describe('runtime identity (IDX-52)', () => {
  it('a packaged prod app is exactly IDX: name, title, notifications, no run-time icon', () => {
    const prod = runtimeIdentity({ isPackaged: true, bundleId: APP_ID });
    expect(prod).toEqual({
      flavor: 'prod', productName: 'IDX', appId: APP_ID, dataDirName: 'IDX', updateChannel: 'latest',
      windowTitle: 'IDX', notificationTitle: 'IDX', dockIcon: undefined,
    });
    expect(PRODUCT_NAME).toBe('IDX');
  });

  it('prod can never pick up a dev string or icon, whatever is user-visible', () => {
    const prod = runtimeIdentity({ isPackaged: true, bundleId: APP_ID });
    const win = buildWindowOptions({ bounds: { x: 0, y: 0, width: 1, height: 1 }, preloadPath: '/p', windowId: 'w', backgroundColor: '#000', title: prod.windowTitle });
    const visible = JSON.stringify({
      prod,
      title: win.title,
      note: notificationCopy({ sessionId: 's', projectId: 'p', kind: 'question', since: 1 }, undefined, undefined, prod.notificationTitle),
      dock: dockEntries([{ sessionId: 's', projectId: 'p', kind: 'question', since: 1 }], () => undefined, () => undefined, prod.notificationTitle),
    });
    for (const m of DEV_MARKERS) expect(visible).not.toContain(m);
  });

  it('an unknown or missing bundle id on a packaged app is prod, never dev', () => {
    for (const bundleId of [undefined, '', 'com.github.Electron', `${APP_ID}.devx`, `${APP_ID}.dev.electron-vite`]) {
      expect(runtimeIdentity({ isPackaged: true, bundleId }).productName).toBe('IDX');
      expect(runtimeIdentity({ isPackaged: true, bundleId }).dockIcon).toBeUndefined();
    }
  });

  it('IDX_BUILD_FLAVOR=nightly on an unpackaged app is the nightly identity, and a packaged stable app ignores that env (IDX-1113)', () => {
    const nightly = runtimeIdentity({ isPackaged: false, bundleId: undefined, env: { IDX_BUILD_FLAVOR: 'nightly' } });
    expect(nightly.productName).toBe(`${PRODUCT_NAME} Nightly`);
    expect(nightly.dataDirName).toBe('IDX-nightly');
    expect(nightly.updateChannel).toBe('nightly');
    const stable = runtimeIdentity({ isPackaged: true, bundleId: APP_ID, env: { IDX_BUILD_FLAVOR: 'nightly' } });
    expect(stable.productName).toBe('IDX');
    expect(stable.dataDirName).toBe('IDX');
  });

  it('electron-vite dev is "IDX Dev" everywhere, with the DEV Dock icon', () => {
    const dev = runtimeIdentity({ isPackaged: false, bundleId: undefined });
    expect(dev.productName).toBe('IDX Dev');
    expect(dev.windowTitle).toBe('IDX Dev');
    expect(dev.notificationTitle).toBe('IDX Dev');
    expect(dev.dockIcon).toBe(APP_ICON.dev.dockPng);
    expect(notificationCopy({ sessionId: 's', projectId: 'p', kind: 'question', since: 1 }, undefined, undefined, dev.notificationTitle).title).toBe('IDX Dev');
  });

  it('the packaged IDX Dev build is "IDX Dev" and keeps its bundle icon', () => {
    const dev = runtimeIdentity({ isPackaged: true, bundleId: `${APP_ID}.dev` });
    expect(dev.productName).toBe('IDX Dev');
    expect(dev.dockIcon).toBeUndefined();
  });
});
