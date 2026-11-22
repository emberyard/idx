import { OPEN_LINKS, CHAT_LINKS, FILE_OPEN, keysFor } from '#config';
import { layout, size } from '@idx/tokens';
import { Copy, ExternalLink, PanelRight } from 'lucide-react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { matchShortcut } from '../keys/shortcuts';
import { copyText } from '../lib/clipboard';
import { usePrefs } from '../theme/prefs';
import { IconButton, type MenuEntry, Tooltip } from '../ui';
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

const tokenPx = (value: string) => Number.parseFloat(value) || 0;

/**
 * How far the open and copy bar reaches above a chip: the button, its padding and hairline, then the gap that keeps
 * the button's own ring off the chip. A path tip adds the usual float offset on top of this.
 */
export function linkActionsClearance(): number {
  return tokenPx(size['control-xs']) + tokenPx(size.spacing) + tokenPx(size.hairline) * 2
    + tokenPx(size['focus-ring']) + tokenPx(size['focus-offset']) + tokenPx(size.spacing);
}

/** Gap a path tip uses so it sits above the action bar instead of on it. */
export const LINK_TIP_GAP = linkActionsClearance() + layout.floatOffset;

/**
 * Which inline edge the action bar should hug so it stays inside the reading column.
 * A bar wider than the space after the chip (the chip sits at the line end) hugs the end and grows back over the chip.
 * A wrapped link is one box as wide as the column, so it keeps the start. A zero-size measure (no layout yet) stays at the start.
 */
export function linkActionsAlign(
  chip: { left: number; right: number },
  barWidth: number,
  frame: { left: number; right: number },
): 'start' | 'end' {
  if (!(barWidth > 0) || !(frame.right > frame.left)) return 'start';
  const pastEnd = chip.left + barWidth > frame.right;
  const pastStart = chip.right - barWidth < frame.left;
  if (pastEnd && !pastStart) return 'end';
  return 'start';
}

function contentEdges(el: Element): { left: number; right: number } {
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const pad = (value: string) => Number.parseFloat(value) || 0;
  return {
    left: box.left + pad(style.paddingLeft) + pad(style.borderLeftWidth),
    right: box.right - pad(style.paddingRight) - pad(style.borderRightWidth),
  };
}

/** The small bar above a link: its buttons hug whichever edge keeps them inside the reading column. */
function LinkActionsBar({ children }: { children: ReactNode }) {
  const bar = useRef<HTMLSpanElement>(null);
  const [align, setAlign] = useState<'start' | 'end'>('start');
  useLayoutEffect(() => {
    const el = bar.current;
    const group = el?.parentElement;
    if (!el || !group) return;
    const place = () => {
      const frame = group.closest('[data-transcript-scroller]') ?? group.parentElement;
      const next = frame ? linkActionsAlign(group.getBoundingClientRect(), el.getBoundingClientRect().width, contentEdges(frame)) : 'start';
      setAlign((prev) => (prev === next ? prev : next));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(group);
    const scroller = group.closest('[data-transcript-scroller]');
    if (scroller) observer.observe(scroller);
    window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, []);
  return (
    <span ref={bar} data-link-actions data-align={align} className="pointer-events-none flex w-max items-center gap-0.5 rounded-md border border-popover-border bg-popover p-0.5 opacity-0 shadow-menu transition-quick group-hover/link:pointer-events-auto group-hover/link:opacity-100 group-focus-within/link:pointer-events-auto group-focus-within/link:opacity-100">
      {children}
    </span>
  );
}

/** Open and copy sit above the link, still in the tab order after it. They used to hang off its right edge and paint on the words that follow. */
export function LinkHoverButtons({ url, openInPanel }: { url: string; openInPanel: OpenInPanel }) {
  const other = useOtherWay(url);
  const hasPanel = openInPanel !== undefined || canOpenInPanel();
  const label = other === 'browser' ? OPEN_LINKS.copy.otherWayBrowser : OPEN_LINKS.copy.otherWayPanel;
  const Icon = other === 'browser' ? ExternalLink : PanelRight;
  return (
    <LinkActionsBar>
      {other === 'panel' && !hasPanel ? null : (
        <Tooltip label={label} keys={keysFor('link.otherWay')}>
          <IconButton label={`${label}: ${redactUrl(url)}`} size="xs" variant="quiet" data-other-way={other}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); openLink(url, { how: other, openInPanel }); }}>
            <Icon aria-hidden />
          </IconButton>
        </Tooltip>
      )}
      <Tooltip label={CHAT_LINKS.copyLink}>
        <IconButton label={`${CHAT_LINKS.copyLink}: ${url}`} size="xs" variant="quiet" data-copy-link
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); void copyText(url, 'Link'); }}>
          <Copy aria-hidden />
        </IconButton>
      </Tooltip>
    </LinkActionsBar>
  );
}

/**
 * ticket 1331: the same bar on a file or folder a message names: open it the other way than a click does (outside the app when a click
 * opens it here), and copy its path. `otherLabel` says where that is ("Open with default app", "Open in Finder").
 */
export function FileHoverButtons({ path, otherLabel, outside, onOther }: { path: string; otherLabel: string; /** The other way leaves the app (its icon is the arrow out). */ outside: boolean; onOther: () => void }) {
  const Icon = outside ? ExternalLink : PanelRight;
  return (
    <LinkActionsBar>
      <Tooltip label={otherLabel} keys={keysFor('link.otherWay')}>
        <IconButton label={`${otherLabel}: ${path}`} size="xs" variant="quiet" data-other-way={outside ? 'outside' : 'here'}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOther(); }}>
          <Icon aria-hidden />
        </IconButton>
      </Tooltip>
      <Tooltip label={FILE_OPEN.copy.copyPath}>
        <IconButton label={`${FILE_OPEN.copy.copyPath}: ${path}`} size="xs" variant="quiet" data-copy-link
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); void copyText(path, 'Path'); }}>
          <Copy aria-hidden />
        </IconButton>
      </Tooltip>
    </LinkActionsBar>
  );
}
