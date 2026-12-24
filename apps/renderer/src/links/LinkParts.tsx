import { OPEN_LINKS, CHAT_LINKS, keysFor } from '#config';
import { Copy, ExternalLink, PanelRight } from 'lucide-react';
import { cloneElement, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type Ref, useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion } from '@idx/tokens';
import { HoverLayer } from '../ui/HoverLayer';
import { matchShortcut } from '../keys/shortcuts';
import { copyText } from '../lib/clipboard';
import { usePrefs } from '../theme/prefs';
import { Button, TruncatePath, type MenuEntry } from '../ui';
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
    if (matchShortcut(e.nativeEvent, keysFor('link.otherWay'))) {
      e.preventDefault();
      e.stopPropagation();
      openLink(url, { how: 'other', openInPanel });
      return;
    }
    // Enter stays the focused link's own click. Naming the table key keeps the coverage check honest.
    if (matchShortcut(e.nativeEvent, keysFor('link.open'))) return;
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
 * ticket 1339: a link in running text shows its actions in a small bar, never inline. On hover (after `CHAT_LINKS.barShowMs`) or keyboard
 * focus a bar floats just below the link's end in the shared layer (ui/Portal, `layer-menu`): its first line is the full address or path
 * (secondary ink, cut in the middle), then "Open outside" (or open it in the app: the other way than a click) and Copy. A transparent bridge
 * (the bar's own padding on the link's side) joins link and bar, so the pointer can travel into it. It stays while the pointer is on the
 * link or the bar or focus is inside, hides `reveal-leave` after leaving, flips above near the window's bottom, and never moves the text
 * (the earlier inline icon kept 28 px of room after every link). ⌘-click still opens the other way; the right-click menu is unchanged.
 * Keyboard: Tab from the link enters the bar, Tab past its last button goes on to what follows the link, Esc closes it.
 */
export interface LinkBarOther { label: string; outside: boolean; onOpen: () => void }
const LEAVE_MS = Number.parseFloat(motion['reveal-leave']);
const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])';
let keyboardLast = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { keyboardLast = true; }, true);
  window.addEventListener('pointerdown', () => { keyboardLast = false; }, true);
}

export function LinkWithBar({ tip, other, extra, hint, copy, children }: {
  /** The bar's first line: the full address or path. */
  tip: string;
  /** The other way than a click (absent when there is none, e.g. no panel). */
  other: LinkBarOther | null;
  /** ticket 1658: one more way (a web link always offers "Open in my browser", even when a click already goes there). */
  extra?: LinkBarOther | null;
  /** ticket 1658: one quiet line under the address (what ⌘-click does). */
  hint?: string;
  copy: { label: string; text: string; what: string };
  /** The link element (`<a>`); it gets the hover and focus handlers. */
  children: ReactElement<Record<string, unknown>>;
}) {
  const [open, setOpen] = useState(false);
  const show = useRef<number | undefined>(undefined);
  const hide = useRef<number | undefined>(undefined);
  const end = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const link = useRef<HTMLElement | null>(null);
  const tipId = useId();
  /** Esc hands focus back to the link: that focus must not open the bar again. */
  const quiet = useRef(false);
  useEffect(() => () => { window.clearTimeout(show.current); window.clearTimeout(hide.current); }, []);
  const stay = () => { window.clearTimeout(hide.current); };
  const enter = (delay: number) => {
    stay();
    window.clearTimeout(show.current);
    if (delay <= 0) setOpen(true);
    else show.current = window.setTimeout(() => setOpen(true), delay);
  };
  const leave = () => {
    window.clearTimeout(show.current);
    window.clearTimeout(hide.current);
    hide.current = window.setTimeout(() => setOpen(false), LEAVE_MS);
  };
  const inside = (n: EventTarget | null) => n instanceof Node && (bar.current?.contains(n) === true || link.current?.contains(n) === true);
  const buttons = () => [...(bar.current?.querySelectorAll<HTMLElement>('button') ?? [])];
  const after = () => {
    const all = [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter((e) => !bar.current?.contains(e));
    const i = link.current ? all.indexOf(link.current) : -1;
    return i >= 0 ? all[i + 1] : undefined;
  };
  const onLinkKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); return; }
    if (e.key === 'Tab' && !e.shiftKey && open) { const first = buttons()[0]; if (first) { e.preventDefault(); first.focus(); } }
  };
  const onBarKey = (e: KeyboardEvent<HTMLElement>) => {
    const bs = buttons();
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); quiet.current = true; link.current?.focus(); return; }
    if (e.key !== 'Tab') return;
    if (e.shiftKey && document.activeElement === bs[0]) { e.preventDefault(); link.current?.focus(); return; }
    if (!e.shiftKey && document.activeElement === bs.at(-1)) { e.preventDefault(); setOpen(false); (after() ?? link.current)?.focus(); }
  };
  const own = children.props as { ref?: Ref<HTMLElement>; onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void; onClick?: (e: MouseEvent<HTMLElement>) => void };
  return (
    <>
      {cloneElement(children, {
        ref: (el: HTMLElement | null) => {
          link.current = el;
          if (typeof own.ref === 'function') own.ref(el);
          else if (own.ref) (own.ref as { current: HTMLElement | null }).current = el;
        },
        'aria-describedby': open ? tipId : undefined,
        onPointerEnter: () => enter(CHAT_LINKS.barShowMs),
        onPointerLeave: leave,
        onFocus: () => { if (quiet.current) { quiet.current = false; return; } if (keyboardLast) enter(0); },
        onBlur: (e: FocusEvent) => { if (!inside(e.relatedTarget)) leave(); },
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => { onLinkKey(e); own.onKeyDown?.(e); },
        // The bar still on its way is dropped too: it came up after the click, over the next line of the text.
        onClick: (e: MouseEvent<HTMLElement>) => { window.clearTimeout(show.current); setOpen(false); own.onClick?.(e); },
      })}
      <span ref={end} aria-hidden data-link-end className="inline-block h-4 w-0 align-text-bottom" />
      <HoverLayer anchor={end} open={open} layerRef={bar} onLost={() => setOpen(false)} data-link-bar=""
        onPointerEnter={stay} onPointerLeave={leave} onFocus={stay} onBlur={(e) => { if (!inside(e.relatedTarget)) leave(); }} onKeyDown={onBarKey}>
        <div role="group" aria-label={CHAT_LINKS.barLabel} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-popover-border bg-popover p-1 shadow-menu">
          <span id={tipId} data-link-tip className="min-w-0 px-1.5 pt-0.5 type-caption text-muted-foreground"><TruncatePath path={tip} /></span>
          {hint ? <span data-link-hint className="min-w-0 px-1.5 type-caption text-muted-foreground">{hint}</span> : null}
          <div className="flex items-center gap-0.5">
            {[other, extra].map((o) => o ? (
              <Button key={o.label} size="sm" variant="quiet" data-other-way={o.outside ? 'outside' : 'here'} aria-label={`${o.label}: ${tip}`}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); o.onOpen(); }}>
                {o.outside ? <ExternalLink aria-hidden /> : <PanelRight aria-hidden />}{o.label}
              </Button>
            ) : null)}
            <Button size="sm" variant="quiet" data-link-copy onClick={(e) => { e.preventDefault(); e.stopPropagation(); void copyText(copy.text, copy.what); }}>
              <Copy aria-hidden />{copy.label}
            </Button>
          </div>
        </div>
      </HoverLayer>
    </>
  );
}

/** The other way of a web link than a click: out to the default browser when a click opens it here, and the reverse. Null when there is none. */
export function useWebLinkOther(url: string, openInPanel: OpenInPanel): LinkBarOther | null {
  const other = useOtherWay(url);
  const hasPanel = openInPanel !== undefined || canOpenInPanel();
  if (other === 'panel' && !hasPanel) return null;
  return { label: other === 'browser' ? OPEN_LINKS.copy.openInBrowser : CHAT_LINKS.openInPanel, outside: other === 'browser', onOpen: () => openLink(url, { how: other, openInPanel }) };
}

/** ticket 1658: "Open in my browser" for the link bar of a web link, whatever a click does. Null when `other` already is it. */
export function useWebLinkBrowser(url: string, openInPanel: OpenInPanel, other: LinkBarOther | null): LinkBarOther | null {
  void openInPanel;
  if (other?.outside) return null;
  return { label: OPEN_LINKS.copy.openInBrowser, outside: true, onOpen: () => openLink(url, { how: 'browser' }) };
}
