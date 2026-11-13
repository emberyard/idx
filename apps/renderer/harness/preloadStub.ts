import { PRODUCT_NAME, appIdentity } from '#config';
import type { BuildFlavor } from '@idx/protocol/config';
import { setPreloadForTests, type BrowserState, type IdxPreload } from '../src/host/preload';

/** Enough of the Electron bridge for the real App to boot in a browser. Unknown calls resolve to null. */
function branch(path: string): unknown {
  const known: Record<string, unknown> = {
    windowId: 'w1',
    windowKind: 'project',
    hostReady: true,
    hostPort: 1,
    hostToken: null,
    appVersion: '0.1.78',
    productName: PRODUCT_NAME,
    devMarker: false,
  };
  const key = path.replace(/^\./, '');
  if (!key.includes('.') && key in known) return known[key];
  return new Proxy(function stub() { return null; }, {
    get(_t, prop) {
      if (prop === 'then') return undefined;
      if (typeof prop !== 'string') return undefined;
      if (prop === 'current') return null;
      return branch(`${path}.${prop}`);
    },
    apply(_t, _this, _args) {
      const leaf = path.split('.').pop() ?? '';
      if (leaf.startsWith('on')) return () => {};
      if (leaf === 'getStatus') return Promise.resolve({ state: 'idle' });
      if (leaf === 'info' && path.includes('rollback')) return Promise.resolve({ state: 'unavailable', message: 'Not in this preview' });
      if (/list|reports|console|devServers/i.test(leaf)) return Promise.resolve([]);
      return Promise.resolve({ state: 'idle', ok: true });
    },
  });
}

/** Tabs for a lab scene. `onState` delivers them at once. Every other call is a no-op. No-arg installs stay on the empty proxy. */
function labBrowser(state: BrowserState): IdxPreload['browser'] {
  const off = () => {};
  return {
    show: off, setBounds: off, hide: off, navigate: off, back: off, forward: off, reload: off, newTab: off,
    openTab: () => Promise.resolve(null),
    selectTab: off, closeTab: off, moveTab: off,
    onState: (_projectId, cb) => { cb(state); return off; },
    capture: () => Promise.resolve(null),
    placeTab: off,
    command: () => Promise.resolve(),
    console: () => Promise.resolve([]),
    selection: () => Promise.resolve(''),
    annotate: () => Promise.resolve({ ok: false } as never),
    annotateShot: () => Promise.resolve(null),
    captureFull: () => Promise.resolve(null),
    captureTab: () => Promise.resolve(null),
    snapshot: () => Promise.resolve(null),
    navigateTab: off, setPrefs: off, backTab: off, forwardTab: off, reloadTab: off,
    devServers: () => Promise.resolve([]),
    stopDevServer: () => Promise.resolve({ ok: true, stopped: 0, forced: 0 }),
    clearRecent: off,
    onDevServers: () => off,
    reports: () => Promise.resolve([]),
    onReports: () => off,
    removeReport: off,
    onUi: () => off,
  };
}

export function installCapturePreload(flavor: BuildFlavor = 'prod', browserState?: BrowserState): void {
  const id = appIdentity(flavor);
  const base = branch('') as IdxPreload;
  const browser = browserState ? labBrowser(browserState) : null;
  setPreloadForTests(new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'productName') return id.productName;
      if (prop === 'appVersion') return flavor === 'nightly' ? '0.1.79-nightly.20261107' : '0.1.78';
      if (prop === 'browser' && browser) return browser;
      return Reflect.get(target, prop, receiver);
    },
  }));
}
