import { OPEN_LINKS, CHAT_LINKS, keysFor } from '#config';
import { Copy, ExternalLink, PanelRight } from 'lucide-react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { useMemo } from 'react';
import { matchShortcut } from '../keys/shortcuts';
import { copyText } from '../lib/clipboard';
import { usePrefs } from '../theme/prefs';
import { IconButton, type MenuEntry } from '../ui';
import { otherWay, redactUrl, resolveRoute, siteOf } from './classify';
import { canOpenInPanel, forgetSite, openLink, rememberSite } from './openLink';

/*
 * ticket 294: the pieces every kind of link shares, so a chat link, a Markdown link, a tool-output link and a terminal link
 * offer the same two ways: the click / Enter (by the setting) and the other way (⌘-click / ⌘↵ / the hover button / the menu).
 */

type OpenInPanel = ((url: string) => void) | undefined;

/** Click: by the setting; ⌘-click: the other way. */
export function onLinkClick(url: string, openInPanel: OpenInPanel) {
  return (e: MouseEvent) => {
    e.preventDefault();
    openLink(url, { how: e.metaKey ? 'other' : 'setting', openInPanel });
  };
}

/** Enter (the browser clicks the focused link itself): by the setting. ⌘↵ the other way. Keys come from the SHORTCUTS table. */
export function onLinkKeyDown(url: string, openInPanel: OpenInPanel) {
  return (e: KeyboardEvent) => {
    if (!matchShortcut(e.nativeEvent, keysFor('link.otherWay'))) return;
    e.preventDefault();
    e.stopPropagation();
    openLink(url, { how: 'other', openInPanel });
  };
}

/** Where a click would take this link right now ('panel' | 'browser'), for labelling the other way. */
export function useOtherWay(url: string): 'panel' | 'browser' {
  const mode = usePrefs((p) => p.linkMode);
  const sites = usePrefs((p) => p.linkSites);
  return otherWay(resolveRoute({ url, mode, sites }));
}

/** The right-click menu of a link: both ways, "always for this site", copy. */
export function useLinkMenuEntries(url: string, openInPanel: OpenInPanel, extra: MenuEntry[] = []): MenuEntry[] {
  const sites = usePrefs((p) => p.linkSites);
  const site = siteOf(url);
  const remembered = site ? sites[site] : undefined;
  const hasPanel = openInPanel !== undefined || canOpenInPanel();
  return useMemo(() => {
    const C = OPEN_LINKS.copy;
    const out: MenuEntry[] = [];
    if (hasPanel) out.push({ kind: 'item', id: 'panel', label: CHAT_LINKS.openInPanel, icon: PanelRight, onSelect: () => openLink(url, { how: 'panel', openInPanel }) });
    out.push({ kind: 'item', id: 'browser', label: CHAT_LINKS.openInBrowser, icon: ExternalLink, onSelect: () => openLink(url, { how: 'browser', openInPanel }) });
    if (site) {
      out.push({ kind: 'separator', id: 'sep-site' });
      out.push({ kind: 'item', id: 'always-browser', label: C.alwaysBrowser(site), checked: remembered === 'browser', onSelect: () => rememberSite(site, 'browser') });
      if (hasPanel) out.push({ kind: 'item', id: 'always-panel', label: C.alwaysPanel(site), checked: remembered === 'panel', onSelect: () => rememberSite(site, 'panel') });
      if (remembered) out.push({ kind: 'item', id: 'forget', label: C.forget(site), onSelect: () => forgetSite(site) });
    }
    out.push({ kind: 'separator', id: 'sep-copy' });
    out.push({ kind: 'item', id: 'copy', label: CHAT_LINKS.copyLink, icon: Copy, onSelect: () => { void copyText(url, 'Link'); } });
    return [...out, ...extra];
  }, [url, openInPanel, hasPanel, site, remembered, extra]);
}

/**
 * ticket 1331: the one extra a link shows on hover (or keyboard focus): a small "open the other way" icon right after its last word, in
 * the same line. It takes no room (a zero-width anchor) so nothing moves, and it is drawn over whatever follows for as long as the pointer
 * is on the link. Copy lives in the right-click menu; the full address or path is the link's tip, under the link (the kit's: a native
 * title on a control is not allowed here).
 */
export function LinkOutsideButton({ label, outside, onOpen }: { /** What the press does and to what: "Open outside: /Users/sam/a.html". */ label: string; /** The press leaves the app (the arrow-out icon); else it opens here. */ outside: boolean; onOpen: () => void }) {
  const Icon = outside ? ExternalLink : PanelRight;
  return (
    <span data-link-out className="relative inline-block h-0 w-0 align-baseline">
      {/* The backing is this wrapper's, so the kit button keeps its own box and the words under it do not show through. */}
      <span className="pointer-events-none absolute bottom-0 left-0.5 z-30 flex translate-y-1 rounded-sm border border-popover-border bg-popover opacity-0 shadow-menu transition-quick group-hover/link:pointer-events-auto group-hover/link:opacity-100 group-focus-within/link:pointer-events-auto group-focus-within/link:opacity-100">
        <IconButton label={label} size="xs" variant="quiet" data-other-way={outside ? 'outside' : 'here'}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpen(); }}>
          <Icon aria-hidden />
        </IconButton>
      </span>
    </span>
  );
}

/** The other-way button of a web link: out to the default browser when a click opens it here, and the reverse. */
export function WebLinkOutside({ url, openInPanel }: { url: string; openInPanel: OpenInPanel }) {
  const other = useOtherWay(url);
  const hasPanel = openInPanel !== undefined || canOpenInPanel();
  if (other === 'panel' && !hasPanel) return null;
  const label = other === 'browser' ? CHAT_LINKS.openInBrowser : CHAT_LINKS.openInPanel;
  return <LinkOutsideButton label={`${label}: ${redactUrl(url)}`} outside={other === 'browser'} onOpen={() => openLink(url, { how: other, openInPanel })} />;
}
