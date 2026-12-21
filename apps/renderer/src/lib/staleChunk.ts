import { STALE_CHUNK } from '@idx/protocol/config-stale-chunk';

/** True when an error means a lazy piece of the app could not be fetched (an update replaced its files under this window). */
export function isChunkLoadError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : typeof err === 'string' ? err : '';
  const low = text.toLowerCase();
  return STALE_CHUNK.patterns.some((p) => low.includes(p));
}

interface ReloadEnv { storage: Pick<Storage, 'getItem' | 'setItem'> | null; now: () => number; reload: () => void }

/** Reload the window once per `reloadWindowMs`. Returns false (and does nothing) when it already did lately. */
export function reloadForStaleChunk(env: ReloadEnv): boolean {
  const last = Number(env.storage?.getItem(STALE_CHUNK.stampKey) ?? 0);
  const now = env.now();
  if (Number.isFinite(last) && last > 0 && now - last < STALE_CHUNK.reloadWindowMs && now >= last) return false;
  try { env.storage?.setItem(STALE_CHUNK.stampKey, String(now)); } catch { /* no storage: reload anyway, once per page life */ }
  env.reload();
  return true;
}

function envFor(win: Window): ReloadEnv {
  let storage: Storage | null = null;
  try { storage = win.sessionStorage; } catch { storage = null; }
  return { storage, now: () => Date.now(), reload: () => win.location.reload() };
}

/** The boundary's button: a real window reload for a chunk error, ignoring the loop guard (the person asked). */
export function reloadWindowNow(win: Window = window): void { win.location.reload(); }

/** Any lazy-piece failure reloads the window once (Vite's own `vite:preloadError`, plus rejections and errors that carry the text). */
export function installStaleChunkReload(win: Window): () => void {
  const env = envFor(win);
  const onPreload = (ev: Event): void => { if (reloadForStaleChunk(env)) ev.preventDefault(); };
  const onRejection = (ev: PromiseRejectionEvent): void => { if (isChunkLoadError(ev.reason)) reloadForStaleChunk(env); };
  const onError = (ev: ErrorEvent): void => { if (isChunkLoadError(ev.error ?? ev.message)) reloadForStaleChunk(env); };
  win.addEventListener('vite:preloadError', onPreload);
  win.addEventListener('unhandledrejection', onRejection);
  win.addEventListener('error', onError);
  return () => {
    win.removeEventListener('vite:preloadError', onPreload);
    win.removeEventListener('unhandledrejection', onRejection);
    win.removeEventListener('error', onError);
  };
}
