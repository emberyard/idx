import { MENUS, MODEL_MENU, MODEL_SWITCHER } from '#config';
import type { LucideIcon } from 'lucide-react';
import { modelQueryRank } from '@idx/protocol/model-search';
import { Check, ChevronRight, Star, X } from 'lucide-react';
import { Loader } from './Loader';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Badge } from './Badge';
import { useBeside, useFloating } from './floating';
import { InlineCode } from './InlineCode';
import { optionDomId } from './Listbox';
import { hintShortcut } from '../keys/hints';
import { Kbd } from './Kbd';
import { ModelName } from './ModelName';
import { Tooltip } from './Tooltip';
import { focusAfter, returnFocus, returnFocusIfLost } from './focus';
import { useOverlayRegistration } from './overlay';
import { Portal } from './Portal';
import { usePresence } from './presence';
import { RiskIcon } from './icons';

export type MenuEntry =
  | { kind: 'item'; id: string; label: string; description?: string; /** One truncated line; the full text stays on `tooltip`. */ oneLine?: boolean; /** The label wraps in full. A warning is never cut short. */ wrap?: boolean; /** No selected fill until the pointer or the keyboard is on it. */ rest?: boolean; /** A control under the description (a link). Clicks do not choose the row. */ extra?: ReactNode; /** Ticket 812: the description is the muted "no description" line. */ quietDescription?: boolean; icon?: LucideIcon; /** Ticket 813: a company mark, drawn in the icon slot. */ glyph?: ReactNode; keys?: string; disabled?: boolean; /** ticket 1879: a dimmed row an action menu keeps (its reason is the point). */ stays?: boolean; destructive?: boolean; /** Red row, like a destructive one (Bypass: a mode that never asks). ticket 1171: never amber, amber is Needs you. */ caution?: boolean; /** ticket 1171: a small glyph at the end of the row, before the tick (the mode bars). */ trailing?: ReactNode; checked?: boolean; /** Leave the menu open (e.g. to switch to a sub-list). */ keepOpen?: boolean; /** ticket 153: small tag after the label (e.g. Early). */ tag?: string; /** ticket 153: a trailing × that runs this and leaves the menu open. */ onRemove?: () => void; removeLabel?: string; /** ticket 632: the row's explanation as hover text and accessible description only (one-line rows). */ tooltip?: string; /** ticket 204: opens these entries in place of the menu's own (a Back row first; ← goes back), e.g. the Open in targets. */ submenu?: MenuEntry[]; /** Ticket 812: stays at the bottom of a searchable menu and is not filtered. */ pin?: 'end'; /** The raw model id, shown small and used by id search. */ code?: string; /** A quiet count, not part of the name. */ quiet?: string; /** Extra search text (provider, capability). */ searchExtra?: string; pinned?: boolean; onPin?: () => void; onSelect: () => void }
  | { kind: 'separator'; id: string }
  | { kind: 'label'; id: string; label: string; /** ticket 98: a quiet pulsing glyph (e.g. a list still loading). */ busy?: boolean; /** Ticket 813: a company mark beside the heading. */ glyph?: ReactNode };

/**
 * Type-ahead: letters typed within `MENUS.typeaheadResetMs` build a prefix; the first label (after the active one,
 * wrapping) that starts with it wins. A repeated single letter cycles through the matches. Section labels are not
 * items, so they are never matched.
 */
export function typeaheadMatch(labels: readonly string[], active: number, state: { text: string; at: number }, key: string, now: number): number | null {
  const fresh = now - state.at > MENUS.typeaheadResetMs;
  const text = (fresh ? '' : state.text) + key.toLowerCase();
  state.text = text;
  state.at = now;
  const cycling = text.length > 1 && [...text].every((c) => c === text[0]);
  const prefix = cycling ? key.toLowerCase() : text;
  // A new search (or cycling) starts after the active item; extending a prefix may stay on it.
  const start = prefix.length === 1 ? active + 1 : active;
  for (let k = 0; k < labels.length; k++) {
    const i = (start + k) % labels.length;
    if (labels[i]?.toLowerCase().startsWith(prefix)) return i;
  }
  return null;
}

/** ticket 1164: a plain menu, or one with labelled sections; item height is `size.control-sm` (28). */
export const DROPDOWN_MENU_VARIANTS = ['menu', 'sections'] as const;
export const DROPDOWN_MENU_SIZE_TOKENS = { md: 'control-sm' } as const;

export interface MenuTriggerProps {
  ref: (el: HTMLElement | null) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  onClick: () => void;
}
export interface DropdownMenuProps {
  label: string;
  entries: MenuEntry[];
  trigger?: (p: MenuTriggerProps) => ReactNode;
  anchorRef?: RefObject<HTMLElement | null>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  /** ticket 2030: the space between the trigger and the menu (px), when it is not the usual one. */
  gap?: number;
  /**
   * ticket 632: where the keyboard cursor (and so the scroll) starts. `checked` (default) suits a picker (the current model, mode…);
   * an action menu whose checked rows are settings far down (the chat menu) opens on its first row, so it never opens scrolled.
   * A submenu always opens on its checked row.
   */
  openOn?: 'checked' | 'first';
  /** ticket 632: `tooltip` keeps every row one line (the description is the row's hover text and its accessible description). */
  descriptions?: 'inline' | 'tooltip';
  /**
   * Ticket 812: a search box pinned to the top. Typing filters the rows (the box, or keys while the menu is focused).
   * Arrows and Enter still move and choose. Rows with `pin: 'end'` stay under the list.
   */
  search?: { label: string; placeholder: string; empty: string; /** Rank by model id (exact, prefix, word, subsequence). */ rank?: 'model'; sort?: { value: 'recent' | 'most' | 'az'; set: (v: 'recent' | 'most' | 'az') => void; labels: { recent: string; most: string; az: string; group: string } } };
  /**
   * The model menu is at least `size.model-menu` and grows with its line up to `size.model-menu-max`. Radius stays xl.
   * A checked row is a tick only (no selected fill). Other menus stay on the shared menu metrics.
   */
  shape?: 'model' | 'chat';
  /** ticket 2036: a menu drawn wider than the usual minimum (styles.css). */
  width?: 'wide';
}

/** True inside a submenu: it is a box of its own, beside the menu it belongs to. */
const inSubmenu = (t: Node): boolean => t instanceof Element && t.closest('[data-submenu]') !== null;

/** ticket 143: the menu open right now (its close), app-wide. */
const openMenu: { current: (() => void) | null } = { current: null };

/** ArrowLeft returns to the menu; ArrowRight moves to the next extra button on the same row. */
function onRowExtraKey(e: KeyboardEvent<HTMLButtonElement>, menuEl: HTMLElement | null): void {
  if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); return; }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    e.stopPropagation();
    const prev = e.currentTarget.previousElementSibling;
    if (prev instanceof HTMLButtonElement) prev.focus();
    else menuEl?.focus();
    return;
  }
  if (e.key === 'ArrowRight') {
    const next = e.currentTarget.nextElementSibling;
    if (next instanceof HTMLButtonElement) { e.preventDefault(); e.stopPropagation(); next.focus(); }
  }
}

/** ticket 2044: a submenu: the row that opened it, how it hands the keyboard back, and how a choice in it closes everything. */
interface Nested { row: HTMLElement; /** Opened from the keyboard: its first row is lit at once. */ byKey: boolean; back(): void; done(refocus: boolean): void }

export function DropdownMenu(props: DropdownMenuProps) { return <MenuBox {...props} />; }

function MenuBox({ nested, label, entries, trigger, anchorRef, open: openProp, onOpenChange, side = 'bottom', align = 'start', gap, openOn = 'checked', descriptions = 'inline', search, shape, width }: DropdownMenuProps & { nested?: Nested }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback((o: boolean) => {
    setOpenState(o);
    onOpenChange?.(o);
  }, [onOpenChange]);
  const triggerEl = useRef<HTMLElement | null>(null);
  // ticket 161: the menu hangs under the element that OPENED it. `anchorRef` is only for menus opened without this trigger
  // (a right-click, a keyboard menu key, a shortcut); passing a wider container (a header's title area) as `anchorRef` while
  // the ⋯ button was the trigger put the menu at the container's edge, mid-window, instead of under the button.
  const viaTrigger = useRef(false);
  if (!open) viaTrigger.current = false;
  const anchor = useMemo<RefObject<HTMLElement | null>>(() => ({
    get current() { return (viaTrigger.current ? triggerEl.current : null) ?? anchorRef?.current ?? triggerEl.current; },
    set current(_: HTMLElement | null) { /* read-only view */ },
  }), [anchorRef]);
  const menu = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open);
  // ticket 1339: the menu closes when its trigger scrolls out of sight or is removed (it used to stay, pinned to nothing).
  const beside = useBeside(nested?.row ?? null, menu, mounted);
  const under = useFloating(anchor, menu, mounted && !nested, { side, align, ...(gap === undefined ? {} : { gap }), avoid: true, onLost: () => { if (open) setOpen(false); } });
  const pos = nested ? beside : under;
  // ticket 2044: a submenu opens beside its row and the menu it came from stays, with that row lit. A submenu can hold submenus
  // (Project settings, then Colour); the left arrow closes one level. The rows are read from `entries`, so they are never an old copy.
  const [subId, setSubId] = useState<string | null>(null);
  const subRow = useRef<HTMLElement | null>(null);
  const subByKey = useRef(false);
  const subEntry = open && subId !== null ? entries.find((e): e is Extract<MenuEntry, { kind: 'item' }> => e.kind === 'item' && e.id === subId && e.submenu !== undefined) ?? null : null;
  useEffect(() => { if (!open) setSubId(null); }, [open]);
  const shown = entries;
  const menuId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  useEffect(() => { if (!open) { setQuery(''); setKeyNav(false); } }, [open]);
  // Ticket 812: the search box filters the body. A pinned row (the effort line) stays, unfiltered, under the list.
  const filtering = search !== undefined;
  const pinned = filtering ? shown.filter((e): e is Extract<MenuEntry, { kind: 'item' }> => e.kind === 'item' && e.pin === 'end') : [];
  const body = useMemo(() => {
    const base = filtering ? shown.filter((e) => !(e.kind === 'item' && e.pin === 'end')) : shown;
    const q = query.trim();
    if (!filtering || q === '') return base;
    if (search.rank === 'model') {
      const scored: Array<{ e: MenuEntry; rank: number }> = [];
      for (const e of base) {
        if (e.kind !== 'item') continue;
        const rank = modelQueryRank(q, { id: e.code ?? e.id, name: e.label, extra: `${e.description ?? ''} ${e.searchExtra ?? ''} ${e.tag ?? ''}` });
        if (rank === null) continue;
        scored.push({ e, rank });
      }
      scored.sort((a, b) => b.rank - a.rank);
      return scored.length > 0 ? scored.map((s) => s.e) : [{ kind: 'label', id: 'search-empty', label: search.empty } satisfies MenuEntry];
    }
    const ql = q.toLowerCase();
    const out: MenuEntry[] = [];
    let section: Extract<MenuEntry, { kind: 'label' }> | null = null;
    let sectionUsed = false;
    for (const e of base) {
      if (e.kind === 'separator') continue;
      if (e.kind === 'label') { section = e; sectionUsed = false; continue; }
const hay = `${e.id} ${e.label} ${e.description ?? ''} ${e.code ?? ''} ${e.searchExtra ?? ''}`.toLowerCase();
      if (!hay.includes(ql)) continue;
      if (section && !sectionUsed) { out.push(section); sectionUsed = true; }
      out.push(e);
    }
    return out.length > 0 ? out : [{ kind: 'label', id: 'search-empty', label: search.empty } satisfies MenuEntry];
  }, [shown, filtering, query, search]);
  // ticket 587: a destructive row after a plain row gets a separator above it (grouped danger rows share one).
  const rows = useMemo<MenuEntry[]>(() => body.flatMap((e, i): MenuEntry[] => {
    const prev = body[i - 1];
    return e.kind === 'item' && e.destructive && prev?.kind === 'item' && !prev.destructive ? [{ kind: 'separator', id: `${e.id}-danger-sep` }, e] : [e];
  }), [body]);
  const liveItem = (e: MenuEntry): e is Extract<MenuEntry, { kind: 'item' }> => e.kind === 'item' && !e.disabled;
  const items = [...body.filter(liveItem), ...pinned.filter(liveItem)];
  const [active, setActive] = useState(0);
  const [keyNav, setKeyNav] = useState(false);
  // ticket 556: the menu's own box: a native page is frozen only where the menu really covers it.
  useOverlayRegistration(open, menu);
  const itemKey = items.map((i) => i.id).join('\n');
  // Opens on the checked item when there is one (the current model, mode…), else the first.
  const initial = !nested && openOn === 'first' ? 0 : Math.max(0, items.findIndex((i) => i.checked));
  useEffect(() => { setActive(initial); }, [itemKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const typeahead = useRef({ text: '', at: 0 });
  // ticket 162: in a menu where rows have icons, a row without one keeps the icon column, so labels line up.
  const anyIcon = shown.some((e) => e.kind === 'item' && (e.icon || e.glyph));
  /** Runs a row: a submenu row opens its entries beside it (again: closes them), any other row closes the menu (unless keepOpen) and acts. */
  const choose = (it: Extract<MenuEntry, { kind: 'item' }>, byKey = false) => {
    if (it.submenu) { subByKey.current = byKey; subRow.current = document.getElementById(optionDomId(menuId, it.id)); setSubId((id) => (id === it.id ? null : it.id)); return; }
    setSubId(null);
    if (!it.keepOpen) close(true);
    it.onSelect();
    hintShortcut(it.keys, it.label);
  };

  // ticket 143: one menu at a time. Opening a menu (right-click on another row, a shortcut, the keyboard menu key) closes
  // whichever was open, so two row menus never stack over the sidebar.
  useEffect(() => {
    if (!open || nested) return;
    const close = () => setOpen(false);
    openMenu.current?.();
    openMenu.current = close;
    return () => { if (openMenu.current === close) openMenu.current = null; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const priorFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    priorFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActive(initial);
    if (nested) return; // the menu it belongs to watches the pointer and Esc for both
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!inSubmenu(t) && !menu.current?.contains(t) && !anchor.current?.contains(t) && !triggerEl.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    // ticket 373: Esc closes the menu even when focus stayed outside it (a terminal keeps focus on its own input, so the menu's
    // own key handler never saw the key and the right-click menu stayed open).
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || menu.current?.contains(e.target as Node) || inSubmenu(e.target as Node)) return;
      e.preventDefault(); e.stopPropagation(); setOpen(false);
    };
    document.addEventListener('keydown', onEsc, true);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onEsc, true); };
  }, [open, anchor, setOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // ticket 1353: the menu takes focus once it is placed. Until then it is `visibility: hidden`, and a hidden element cannot take focus, so the
  // keyboard stayed on the trigger: arrows, Home, End and type-to-find did nothing in any menu.
  const placed = pos !== null && pos !== undefined;
  const tookFocus = useRef(false);
  useEffect(() => {
    if (!open) { tookFocus.current = false; return; }
    if (!placed || tookFocus.current) return;
    tookFocus.current = true;
    (searchRef.current ?? menu.current)?.focus({ preventScroll: true });
  }, [open, placed]);
  // ticket 1353: however the menu closed (Esc, a click away, choosing, its trigger scrolling away), focus that was left on nothing goes back to
  // the control that opened it (or the message box when that control is gone), never to the page body.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) { wasOpen.current = true; return; }
    if (!wasOpen.current || nested) return;
    wasOpen.current = false;
    returnFocusIfLost(anchor.current ?? triggerEl.current, priorFocus.current);
  }, [open, anchor]);
  // A menu its owner unmounts while it is open (rendered only while open) has no closing render: it hands focus back as it goes.
  const openNow = useRef(open);
  openNow.current = open;
  useEffect(() => () => { if (openNow.current && !nested) returnFocusIfLost(anchor.current ?? triggerEl.current, priorFocus.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the active row visible when the list scrolls inside its cap (keyboard or type-ahead).
  useEffect(() => {
    if (!mounted) return;
    const el = menu.current?.querySelector<HTMLElement>('[data-active]');
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active, mounted, pos?.maxHeight]);

  const close = (refocus: boolean) => {
    if (nested) { nested.done(refocus); return; }
    setOpen(false);
    const trigger = anchor.current;
    const area = trigger?.closest('[data-pickers]')?.closest('form')?.querySelector('textarea');
    // ticket 793: a composer menu returns focus to the message box, so the chip does not keep a focus ring.
    if (area instanceof HTMLTextAreaElement) {
      queueMicrotask(() => { if (!document.querySelector('[role="dialog"]')) area.focus(); });
    } else if (refocus) returnFocus(trigger, priorFocus.current); // ticket 1353: an anchor that cannot take focus (a wrapper span) hands it to what opened the menu
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target === searchRef.current) {
      e.stopPropagation();
      // The search box owns these keys: a space is part of the query, Home/End move the caret.
      if (e.key === ' ' || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') return;
    }
    if (closing) { e.preventDefault(); return; } // leaving: a second Enter must not run the item again
    const last = items.length - 1;
    const sortEl = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-sort-option]') : null;
    if (sortEl && search?.sort) {
      const order = ['recent', 'most', 'az'] as const;
      const cur = sortEl.getAttribute('data-sort-option') as (typeof order)[number];
      const at = order.indexOf(cur);
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (step !== 0 && at >= 0) {
        e.preventDefault();
        const next = order[(at + step + order.length) % order.length]!;
        search.sort.set(next);
        queueMicrotask(() => menu.current?.querySelector<HTMLElement>(`[data-sort-option="${next}"]`)?.focus());
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && at >= 0) { e.preventDefault(); search.sort.set(cur); return; }
      if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); searchRef.current?.focus(); return; }
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setKeyNav(true); setActive((i) => (i + 1) % Math.max(items.length, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (nested) setKeyNav(true); setActive((i) => (i - 1 + items.length) % Math.max(items.length, 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(last); }
    else if (e.key === 'PageDown') { e.preventDefault(); setActive((i) => Math.min(last, i + MENUS.pageStep)); }
    else if (e.key === 'PageUp') { e.preventDefault(); setActive((i) => Math.max(0, i - MENUS.pageStep)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const it = items[active]; if (it) choose(it, true); }
    else if (e.key === 'ArrowRight' && items[active]?.submenu) { e.preventDefault(); if (subId !== items[active]!.id) choose(items[active]!, true); }
    else if (e.key === 'ArrowRight') {
      const it = items[active];
      const row = it ? document.getElementById(optionDomId(menuId, it.id)) : null;
      const extra = row?.querySelector('button');
      if (extra) { e.preventDefault(); extra.focus(); }
    }
    else if (e.key === 'ArrowLeft' && nested) { e.preventDefault(); nested.back(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') {
      // From the search box, Tab reaches the sort radios before it leaves the menu.
      if (!e.shiftKey && e.target === searchRef.current && search?.sort) {
        const first = menu.current?.querySelector<HTMLElement>('[data-sort-option]');
        if (first) { e.preventDefault(); first.focus(); return; }
      }
      // Tab leaves the menu and continues from the control that opened it, not from the portal at the end of the page.
      e.preventDefault();
      if (nested) { nested.back(); return; }
      const trigger = anchor.current ?? priorFocus.current;
      const backward = e.shiftKey;
      close(false);
      queueMicrotask(() => focusAfter(trigger, backward));
    }
    else if (filtering && e.key === 'Backspace' && e.target !== searchRef.current) { e.preventDefault(); setQuery((q) => q.slice(0, -1)); }
    else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (filtering) {
        if (e.target !== searchRef.current) { e.preventDefault(); setQuery((q) => q + e.key); }
        return;
      }
      e.preventDefault();
      const next = typeaheadMatch(items.map((i) => i.label), active, typeahead.current, e.key, e.timeStamp);
      if (next !== null) setActive(next);
    }
  };

  return (
    <>
      {trigger?.({
        ref: (el) => { triggerEl.current = el; },
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        onClick: () => { viaTrigger.current = true; setOpen(!open); },
      })}
      {mounted ? (
        <Portal>
          <div
            ref={menu}
            role="menu"
            data-menu-width={width} data-kit="dropdown-menu" data-variant={rows.some((e) => e.kind === 'label') ? 'sections' : 'menu'} data-menu-shape={shape}
            data-closing={closing || undefined}
            aria-hidden={closing || undefined}
            aria-label={label}
            data-submenu={nested ? '' : undefined}
            id={menuId}
            tabIndex={-1}
            // ticket 587: focus stays on this container; the screen reader follows the active row (same model as the listboxes).
            aria-activedescendant={items[active] ? optionDomId(menuId, items[active].id) : undefined}
            onKeyDown={onKeyDown}
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: shape === 'model' && pos?.maxHeight !== undefined ? `min(${MODEL_SWITCHER.listVh}vh, ${pos.maxHeight}px)` : pos?.maxHeight, maxWidth: pos ? `min(var(${shape === 'model' ? '--idx-size-model-menu-max' : '--idx-size-menu-max'}), ${pos.maxWidth}px)` : undefined, visibility: pos ? 'visible' : 'hidden' }}
            className={cn('app-no-drag fixed layer-menu min-w-menu-min animate-popup-in overscroll-contain overflow-x-hidden border border-popover-border bg-popover p-1 text-sm shadow-menu outline-none data-[closing]:pointer-events-none data-[closing]:animate-popup-out', shape === 'model' ? 'w-max min-w-model-menu max-w-model-menu-max rounded-xl' : 'rounded-lg', shape === 'chat' && 'min-w-chat-menu', filtering ? 'flex flex-col overflow-y-hidden' : 'overflow-y-auto', filtering && shape !== 'model' && 'min-w-80')}
          >
            {filtering && search ? (
              <input
                ref={searchRef}
                type="search"
                data-model-search
                aria-label={search.label}
                aria-activedescendant={items[active] ? optionDomId(menuId, items[active].id) : undefined}
                placeholder={search.placeholder}
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
                onKeyDown={onKeyDown}
                className="sticky top-0 layer-sticky mb-1 h-control-sm shrink-0 rounded-sm border border-border bg-background px-2 text-sm text-foreground placeholder:text-muted-foreground focus-ring"
              />
            ) : null}
            {filtering && search?.sort ? (
              <div role="group" aria-label={search.sort.labels.group} className="mb-1 flex gap-1">
                {(['recent', 'most', 'az'] as const).map((id) => (
                  <button key={id} type="button" data-sort-option={id} aria-pressed={search.sort!.value === id}
                    className="h-control-xs rounded-sm px-2 text-xs text-muted-foreground focus-ring aria-pressed:bg-overlay-selected aria-pressed:text-foreground"
                    onClick={() => search.sort!.set(id)}>
                    {id === 'recent' ? search.sort!.labels.recent : id === 'most' ? search.sort!.labels.most : search.sort!.labels.az}
                  </button>
                ))}
              </div>
            ) : null}
            <div className={filtering ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain' : 'contents'}>
            {rows.map((e) => {
              if (e.kind === 'separator') return <div key={e.id} role="separator" className="mx-1 my-1 h-px bg-separator" />;
              if (e.kind === 'label') {
                return (
                  <div key={e.id} role={e.busy ? 'status' : undefined} className="flex items-center gap-2 px-2 pt-1.5 pb-0.5 sidebar-head text-subtle-foreground">
                    {e.glyph ?? null}{e.busy ? <span data-busy className="inline-flex size-icon-sm shrink-0 items-center justify-center"><Loader /></span> : null}{e.label}
                  </div>
                );
              }
              const idx = items.indexOf(e);
              // ticket 587: a destructive row carries a shield in the danger colour in place of its own icon. In a menu with no icons it keeps
              // the red label only (ticket 1355: the shield alone gave one row an icon, so the labels sat on two edges).
              const Icon = e.destructive && anyIcon ? RiskIcon : e.icon;
              const domId = optionDomId(menuId, e.id);
              const dim = e.disabled && 'opacity-(--idx-effect-disabled-opacity)';
              // ticket 1191: the hover text is the kit tooltip on the row (it was a browser title on the row and on a one-line description).
              const rowTip = e.tooltip ?? ((descriptions === 'tooltip' || shape === 'model' || e.oneLine) && e.description ? e.description : '');
              // The row's `-desc` span already reads these words: the tooltip adds no second description.
              const descSaysIt = rowTip !== '' && (rowTip === e.description || (!e.description && rowTip === e.tooltip));
              return (
                <Tooltip key={e.id} bare describe={!descSaysIt} label={rowTip}>
                <div
                  id={domId}
                  // ticket 639: the name is the label (and its tag) only; the explanation is the description, never part of the name.
                  aria-labelledby={`${domId}-label`}
                  aria-describedby={e.description || e.tooltip ? `${domId}-desc` : undefined}
                  role={e.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={e.checked}
                  aria-disabled={e.disabled || undefined}
                  data-active={(idx === active && (keyNav || (!e.rest && (!nested || nested.byKey)))) || undefined}
                  data-sub-open={e.id === subEntry?.id || undefined}
                  {...(e.submenu ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': e.id === subEntry?.id } : {})}
                  onMouseEnter={() => { if (idx >= 0) { setKeyNav(true); setActive(idx); } }}
                  onClick={() => { if (!e.disabled) choose(e); }}
                  className={cn(
                    'group/mi flex min-h-control-sm min-w-0 max-w-full cursor-default gap-2 rounded-md px-2 py-1 transition-quick',
                    e.wrap ? 'items-start whitespace-normal' : 'items-center',
                    'data-[active]:bg-overlay-selected data-[sub-open]:bg-overlay-selected [&_svg]:size-icon-sm',
                    e.destructive || e.caution ? 'text-danger-text [&_svg]:text-danger-text' : '[&_svg]:text-muted-foreground',
                  )}
                >
                  {(e.glyph || Icon || anyIcon) ? (
                    <span className={cn('flex size-icon-sm shrink-0 items-center justify-center', (e.description && descriptions !== 'tooltip') || e.extra ? 'self-start mt-0.5' : '')}>
                      {e.glyph ?? (Icon ? <Icon aria-hidden className={cn(dim)} /> : <span aria-hidden className="size-icon-sm shrink-0" />)}
                    </span>
                  ) : null}
                  <span data-menu-label className={cn('flex min-w-0 max-w-full flex-col', shape === 'model' ? 'w-full' : 'flex-1')}>
                    <span id={`${domId}-label`} className="flex min-w-0 items-center gap-1.5">
                      {/* ticket 1370: a model name is cut in the middle with its tag kept, the search's letters marked, the whole name in the app tooltip. */}
                      {shape === 'model' && !e.wrap
                        ? <Tooltip label={[e.label, e.code && e.code !== e.label ? e.code : null].filter(Boolean).join('\n')} show={keyNav && idx === active} className="min-w-0 flex-1"><span className={cn('flex min-w-0 flex-1', dim)}><ModelName text={e.label} query={search?.rank === 'model' ? query : undefined} className="min-w-0 flex-1" /></span></Tooltip>
                        : <span className={cn(e.wrap ? 'whitespace-normal text-pretty' : 'truncate', dim)}>{e.label}</span>}
                      {e.tag ? <Badge>{e.tag}</Badge> : null}
                    </span>
                    {e.code && e.code !== e.label ? <span aria-hidden className="block min-w-0 max-w-full type-code text-muted-foreground">{shape === 'model' ? <ModelName text={e.code} /> : <span className="block truncate">{e.code}</span>}</span> : null}
                    {e.quiet ? <span aria-hidden className="min-w-0 truncate text-xs text-muted-foreground">{e.quiet}</span> : null}
                    {/* A model hint stays one line. Past the menu cap it truncates; the menu itself is the piece that grows. */}
                    {/* ticket 587: only the label and icon dim; the reason keeps normal muted contrast (the whole-row opacity made it 2.78:1). */}
                    {e.tooltip && !e.description ? <span id={`${domId}-desc`} className="sr-only">{e.tooltip}</span> : null}
                    {e.description ? <span id={`${domId}-desc`} className={descriptions === 'tooltip' ? 'sr-only' : cn('min-w-0 text-xs text-muted-foreground', shape === 'model' || e.oneLine ? 'truncate' : 'text-pretty')}><InlineCode text={e.description} /></span> : null}
                    {e.extra ? <span className="mt-0.5" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>{e.extra}</span> : null}
                  </span>
                  {e.trailing ?? null}
                  {e.checked ? <Check aria-hidden /> : null}
                  {e.submenu ? <ChevronRight aria-hidden className="shrink-0" /> : null}
                  {/* ticket 1259 polish: a shortcut hint is quiet text at the row's right edge in tertiary ink; on the highlighted row it takes the row's ink. */}
                  {e.keys ? <Kbd keys={e.keys} className="ml-auto shrink-0 bg-transparent px-0 text-subtle-foreground group-data-[active]/mi:text-foreground" /> : null}
                  {e.onPin ? (
                    <button type="button" aria-label={e.pinned ? MODEL_MENU.copy.unpin : MODEL_MENU.copy.pin} aria-pressed={e.pinned === true} data-testid={`pin:${e.id}`}
                      className="grid size-control-xs shrink-0 place-items-center rounded-sm state-fill focus-ring"
                      onKeyDown={(ev) => onRowExtraKey(ev, menu.current)}
                      onClick={(ev) => { ev.stopPropagation(); e.onPin?.(); }}><Star aria-hidden className={e.pinned ? 'fill-current' : ''} /></button>
                  ) : null}
                  {e.onRemove ? (
                    <Tooltip label={e.removeLabel ?? 'Remove'}><button type="button" aria-label={e.removeLabel ?? 'Remove'} data-testid={`remove:${e.id}`}
                      className="grid size-control-xs shrink-0 place-items-center rounded-sm state-fill focus-ring"
                      onKeyDown={(ev) => onRowExtraKey(ev, menu.current)}
                      onClick={(ev) => { ev.stopPropagation(); e.onRemove?.(); }}><X aria-hidden /></button></Tooltip>
                  ) : null}
                </div>
                </Tooltip>
              );
            })}
            </div>
            {pinned.length > 0 ? (
              <div className="shrink-0 border-t border-border pt-1">
                {pinned.map((e) => {
                  const idx = items.indexOf(e);
                  const domId = optionDomId(menuId, e.id);
                  return (
                    <div
                      key={e.id}
                      id={domId}
                      aria-labelledby={`${domId}-label`}
                      role={e.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                      aria-checked={e.checked}
                      data-active={idx === active || undefined}
                      data-pin="end"
                      onMouseEnter={() => idx >= 0 && setActive(idx)}
                      onClick={() => { if (!e.disabled) choose(e); }}
                      className="flex min-h-control-sm cursor-default items-center gap-2 rounded-md px-2 py-1 data-[active]:bg-overlay-selected"
                    >
                      <span id={`${domId}-label`} className="min-w-0 flex-1 truncate">{e.label}</span>
                      {e.trailing ?? null}
                      {e.submenu ? <ChevronRight aria-hidden className="shrink-0" /> : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        </Portal>
      ) : null}
      {subEntry && subRow.current ? (
        <MenuBox key={subEntry.id} label={subEntry.label} entries={subEntry.submenu!} open descriptions={descriptions}
          nested={{ row: subRow.current, byKey: subByKey.current, back: () => { setSubId(null); (searchRef.current ?? menu.current)?.focus({ preventScroll: true }); }, done: (refocus) => { setSubId(null); close(refocus); } }} />
      ) : null}
    </>
  );
}
