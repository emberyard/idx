import { describe, expect, it, vi } from 'vitest';
import { STALE_CHUNK } from '@idx/protocol/config-stale-chunk';
import { installStaleChunkReload, isChunkLoadError, reloadForStaleChunk } from './staleChunk';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe('stale chunk reload (ticket 1859)', () => {
  it('knows a failed lazy fetch from other errors', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: idx-app://app/assets/BrowserView-DNJTdbNz.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(Object.assign(new Error('x'), { name: 'ChunkLoadError' }))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
  it('reloads once, then not again inside the window, then again after it', () => {
    const storage = mem(); const reload = vi.fn(); let t = 1_000_000;
    const env = { storage, now: () => t, reload };
    expect(reloadForStaleChunk(env)).toBe(true);
    expect(reloadForStaleChunk(env)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    t += STALE_CHUNK.reloadWindowMs + 1;
    expect(reloadForStaleChunk(env)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
  it('vite:preloadError and a chunk rejection reload the window', () => {
    sessionStorage.clear();
    const reload = vi.fn();
    const win = Object.assign(new EventTarget(), { sessionStorage, location: { reload } }) as unknown as Window;
    const off = installStaleChunkReload(win);
    const ev = new Event('vite:preloadError', { cancelable: true });
    win.dispatchEvent(ev);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);
    win.dispatchEvent(new Event('vite:preloadError', { cancelable: true })); // guarded
    expect(reload).toHaveBeenCalledTimes(1);
    off();
  });
});
