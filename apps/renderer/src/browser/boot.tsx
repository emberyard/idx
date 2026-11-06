import { createRpcClient } from '@idx/protocol/rpc';
import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';
import { browserSocketUrl } from './surface';

/**
 * Desktop renderer entry for a normal browser tab. Loaded only when the document is
 * marked data-idx-surface="browser". No Electron preload and no daemon token:
 * the socket is same-origin and the browser sends the pairing cookie.
 * The phone gateway also serves its own page at /desktop. This path is for a
 * renderer document served the same way.
 */
export function mountBrowser(root: HTMLElement): void {
  const C = DESKTOP_BROWSER.copy;
  const view = document.createElement('p');
  view.textContent = C.title;
  root.replaceChildren(view);
  const socket = new WebSocket(browserSocketUrl(window.location));
  const rpc = createRpcClient(socket as never);
  void rpc.ready.then(async () => {
    const listed = await rpc.call('session.list', {});
    view.textContent = listed.length ? listed.map((s) => s.title || 'Chat').join('\n') : C.empty;
  }).catch(() => {
    view.textContent = C.unavailable;
  });
}
