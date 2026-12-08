import { OPEN_LINKS, type OpenLinkWay } from '#config';
import { create } from 'zustand';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';
import { otherWay, redactUrl, resolveRoute, siteOf, webUrl } from './classify';
import { markLoginWarned } from './loginWarning';

/*
 * ticket 294: carrying out "open this web link". Every link in the app (chat, Markdown, tool output, terminals, palette)
 * comes through `openLink`, so the setting, the per-site memory and the sign-in rule apply the same everywhere.
 */

/** Opens a URL in the Browser panel of the project in front. Registered by the app shell; absent where there is no project. */
type PanelOpener = (url: string) => boolean;
let panelOpener: PanelOpener | null = null;
export function setPanelOpener(fn: PanelOpener | null): void { panelOpener = fn; }
export const canOpenInPanel = (): boolean => panelOpener !== null;

/** The link last opened and where it went: "Open link in the other browser" in ⌘K re-opens it the other way. */
let last: { url: string; way: OpenLinkWay } | null = null;
export const clearLastOpened = (): void => { last = null; };
export const lastOpened = (): { url: string; way: OpenLinkWay } | null => last;

/** "Ask each time": the link waiting for an answer (the chooser reads this). */
export const useLinkAsk = create<{ pending: { url: string; openInPanel?: ((url: string) => void) | undefined } | null; ask(p: { url: string; openInPanel?: ((url: string) => void) | undefined }): void; close(): void }>((set) => ({
  pending: null,
  ask: (pending) => set({ pending }),
  close: () => set({ pending: null }),
}));

export interface OpenOptions {
  /**
   * 'setting' (default): by the precedence. 'other': the opposite of where it would normally go. 'panel' / 'browser': this
   * very choice, over everything else.
   */
  how?: 'setting' | 'other' | OpenLinkWay;
  /** Where "built-in browser" is for this link (its chat's project); the shell's panel opener when absent. */
  openInPanel?: ((url: string) => void) | undefined;
}

function toBrowser(url: string): void {
  void Promise.resolve(preload().openExternal(url)).catch(() => {});
}

function toPanel(url: string, openInPanel?: (url: string) => void): void {
  if (openInPanel) { openInPanel(url); return; }
  // No project to hold a Browser panel (Home, a bare window): the default browser, as before.
  if (!panelOpener?.(url)) toBrowser(url);
}

/** Opens `url` as the settings, the user's memory and the options say. Anything that is not http(s) is ignored. */
export function openLink(url: string, o: OpenOptions = {}): void {
  if (!webUrl(url)) return;
  const prefs = usePrefs.getState();
  const hasPanel = o.openInPanel !== undefined || panelOpener !== null;
  const normal = resolveRoute({ url, mode: prefs.linkMode, sites: prefs.linkSites });
  const how = o.how ?? 'setting';
  if (how === 'panel' || how === 'browser') return go(url, how, o, hasPanel);
  // ticket 1658: a sign-in link always goes to the person's own browser, also with the other-way gesture (⌘-click).
  if (how === 'other') return go(url, normal.reason === 'sign-in' ? 'browser' : otherWay(normal), o, hasPanel);
  if (normal.to === 'ask') {
    if (!hasPanel) return go(url, 'browser', o, hasPanel);
    useLinkAsk.getState().ask({ url, openInPanel: o.openInPanel });
    return;
  }
  go(url, normal.to, o, hasPanel);
  if (normal.reason === 'sign-in') {
    // One line, one click back: "Open in built-in browser instead". Never shows the query string (OAuth state, codes).
    toast({
      title: OPEN_LINKS.copy.authToast,
      description: redactUrl(url),
      ...(hasPanel ? { action: { label: OPEN_LINKS.copy.authUndo, onClick: () => { const s = siteOf(url); if (s) markLoginWarned(s); openLink(url, { ...o, how: 'panel' }); } } } : {}),
    });
  }
}

function go(url: string, way: OpenLinkWay, o: OpenOptions, hasPanel: boolean): void {
  last = { url, way };
  if (way === 'panel' && hasPanel) toPanel(url, o.openInPanel);
  else toBrowser(url);
}

/** "Always open <site> in…" (and the chooser's "Remember"): stored per user, listed and removable in Settings. */
export function rememberSite(site: string, way: OpenLinkWay): void {
  const { linkSites, update } = usePrefs.getState();
  const next = { ...linkSites, [site]: way };
  const keys = Object.keys(next);
  if (keys.length > OPEN_LINKS.maxSites) delete next[keys[0]!];
  update({ linkSites: next });
}
export function forgetSite(site: string): void {
  const { linkSites, update } = usePrefs.getState();
  const next = { ...linkSites };
  delete next[site];
  update({ linkSites: next });
}

/** The command-palette entry: the link last opened, the other way. */
export function openLastTheOtherWay(): boolean {
  if (!last) return false;
  openLink(last.url, { how: last.way === 'panel' ? 'browser' : 'panel' });
  return true;
}
