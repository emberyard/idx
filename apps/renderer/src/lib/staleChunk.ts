import { STALE_CHUNK } from '@idx/protocol/config-stale-chunk';

/** True when an error means a lazy piece of the app could not be fetched (an update replaced its files under this window). */
export function isChunkLoadError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : typeof err === 'string' ? err : '';
  const low = text.toLowerCase();
  return STALE_CHUNK.patterns.some((p) => low.includes(p));
}

interface ReloadEnv { storage: Pick<Storage, 'getItem' | 'setItem'> | null; now: () => number; reload: () => void }

/**
 * Reload the window once per `reloadWindowMs`, at most `maxAutoReloads` times per window session. Returns false (and does
 * nothing) when it already did lately, when the cap is used up, or when the stamp cannot be recorded (no stamp = no loop
 * guard, so it never reloads by itself; the error and its button show instead).
 */
export function reloadForStaleChunk(env: ReloadEnv): boolean {
  if (!env.storage) return false;
  let raw: string | null;
  try { raw = env.storage.getItem(STALE_CHUNK.stampKey); } catch { return false; }
  const [lastText, countText] = (raw ?? '').split(':');
  const last = Number(lastText);
  const count = Number.isFinite(Number(countText)) && countText !== undefined ? Number(countText) : last > 0 ? 1 : 0;
  const now = env.now();
  if (count >= STALE_CHUNK.maxAutoReloads) return false;
  if (Number.isFinite(last) && last > 0 && now - last < STALE_CHUNK.reloadWindowMs && now >= last) return false;
  try { env.storage.setItem(STALE_CHUNK.stampKey, `${now}:${count + 1}`); } catch { return false; }
  if (env.storage.getItem(STALE_CHUNK.stampKey) !== `${now}:${count + 1}`) return false;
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
