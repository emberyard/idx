import { PRODUCT_NAME, appIdentity } from '#config';
import type { BuildFlavor } from '@idx/protocol/config';
import { setPreloadForTests, type IdxPreload } from '../src/host/preload';

/** ticket 1247: a lab scene may answer one bridge call with its own data (`.browser.reports` → the Reports list). */
const overrides = new Map<string, (...args: unknown[]) => unknown>();
export function setLabBridge(path: string, fn: ((...args: unknown[]) => unknown) | null): void { if (fn) overrides.set(path, fn); else overrides.delete(path); }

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
    // Shortcuts spell ⌘ only when this is darwin. A missing key is a truthy proxy, which paints Ctrl+.
    platform: 'darwin',
  };
  const key = path.replace(/^\./, '');
  if (!key.includes('.') && key in known) return known[key];
  return new Proxy(function stub() { return null; }, {
    get(_t, prop) {
      if (prop === 'then') return undefined;
      if (typeof prop !== 'string') return undefined;
      if (prop === 'current' && !path.endsWith('windowButtons')) return null;
      return branch(`${path}.${prop}`);
    },
    apply(_t, _this, args) {
      const own = overrides.get(path);
      if (own) return own(...args);
      const leaf = path.split('.').pop() ?? '';
      if (leaf.startsWith('on')) return () => {};
      if (leaf === 'getStatus') return Promise.resolve({ state: 'idle' });
      // IDX-1374: no still of a native page in the lab (a dialog over the Browser read `{ state }` as one and crashed the panel).
      if (leaf === 'snapshot') return Promise.resolve(null);
      if (leaf === 'info' && path.includes('rollback')) return Promise.resolve({ state: 'unavailable', message: 'Not in this preview' });
      if (/list|reports|console|devServers/i.test(leaf)) return Promise.resolve([]);
      return Promise.resolve({ state: 'idle', ok: true });
    },
  });
}

export function installCapturePreload(flavor: BuildFlavor = 'prod'): void {
  const id = appIdentity(flavor);
  const base = branch('') as IdxPreload;
  setPreloadForTests(new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'productName') return id.productName;
      if (prop === 'appVersion') return flavor === 'nightly' ? '0.1.79-nightly.20261107' : '0.1.78';
      return Reflect.get(target, prop, receiver);
    },
  }));
}
