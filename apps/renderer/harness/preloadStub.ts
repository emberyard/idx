import { PRODUCT_NAME } from '#config';
import { setPreloadForTests, type IdxPreload } from '../host/preload';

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
      if (/list|reports|console|devServers/i.test(leaf)) return Promise.resolve([]);
      return Promise.resolve({ state: 'idle', ok: true });
    },
  });
}

export function installCapturePreload(): void {
  setPreloadForTests(branch('') as IdxPreload);
}
