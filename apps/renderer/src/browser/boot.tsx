import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';

/**
 * The Mac window never takes this path. A renderer document marked as the browser
 * surface sends the person to the gateway page, which is the chat. This file does
 * not open a socket and does not read a token.
 */
export function mountBrowser(root: HTMLElement): void {
  const link = document.createElement('a');
  link.href = DESKTOP_BROWSER.pagePath;
  link.textContent = DESKTOP_BROWSER.copy.name;
  root.replaceChildren(link);
}
