import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';

/** True when this document was served as the browser chat (never inside Electron). */
export function isBrowserSurface(doc: { documentElement?: { dataset?: { idxSurface?: string } } } | undefined): boolean {
  return doc?.documentElement?.dataset?.idxSurface === 'browser';
}

/** Same-origin socket. No token in the URL. */
export function browserSocketUrl(location: { protocol: string; host: string }): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${DESKTOP_BROWSER.wsPath}`;
}

export function browserMethodAllowed(method: string): boolean {
  return (DESKTOP_BROWSER.methods as readonly string[]).includes(method);
}
