import { keysFor, TAB_CLOSE } from '#config';
import { type MouseEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { isContextMenuKey } from '../lib/dom';
import { Button, IconButton } from './Button';
import { Dialog } from './Dialog';
import { DialogFooter } from './DialogFooter';
import { DropdownMenu, type MenuEntry } from './DropdownMenu';
import { menuModel } from './menuModel';
import { type ClosableTab, type CloseWhich, closeManyRows, lossCount, registerCloseAllScope, tabsToClose } from './tabClose';
import { Tooltip } from './Tooltip';
import { MoreIcon } from './icons';

const C = TAB_CLOSE.copy;

export interface TabCloseOptions {
  /** The strip's tabs in strip order. */
  tabs: readonly ClosableTab[];
  /** The tab in front: the pivot of the overflow control and of ⌥⌘W. */
  front: string | null;
  /** What one tab and many tabs are called in the confirm ("terminal", "terminals"). */
  noun: { one: string; many: string };
  /** The strip's own single close (the × path, with whatever it asks first). */
  closeOne(id: string): void;
  /** Closes these tabs now, each through the same path as its single close (the confirm, if any, has been answered). */
  closeMany(ids: string[], which: CloseWhich): void;
  /** Which of these tabs would lose something if closed now (a running command). Leave out when closing never loses work. */
  loses?: (id: string) => boolean | Promise<boolean>;
  /** The confirm's body for `n` tabs that would lose something ("2 are still running a command. Closing stops them."). */
  lossNote?: (n: number) => string;
  /** The single close's key, shown on the Close row of the tab in front. */
  closeKeys?: string;
  /** Rows the strip adds under the closing rows (Reopen closed tab). */
  extra?: MenuEntry[];
  /** Test id of the overflow control. */
  moreTestId?: string;
}

/**
 * ticket 1374: ONE set of closing actions for every tab strip.
 * - Right-click a tab (or the context-menu key on it): Close, Close others, Close to the right, Close all.
 * - The "More tab actions" control at the strip's end (2+ tabs): Close others, Close all (from the tab in front).
 * - Middle click closes the tab.
 * - ⌥⌘W closes every tab of the strip that has focus.
 * Closing many is immediate unless something would be lost: then one in-app confirm names the count, with "Close all" the default button.
 * Pinned tabs stay. The strip spreads `stripProps` on the element holding its tabs (events are delegated) and `tabAttrs(id)` on each tab.
 */
export function useTabClose(o: TabCloseOptions) {
  const opts = useRef(o);
  opts.current = o;
  const scope = useId();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const [ask, setAsk] = useState<{ which: CloseWhich; ids: string[]; lost: number } | null>(null);
  const go = useRef<HTMLButtonElement>(null);
  const asking = useRef(0);

  /** Close others / to the right / all from `pivot`: at once, or after the one confirm when something would be lost. */
  const request = async (which: CloseWhich, pivot: string): Promise<void> => {
    const { tabs, loses, closeMany } = opts.current;
    const ids = tabsToClose(tabs, pivot, which).map((t) => t.id);
    if (ids.length === 0) return;
    const n = ++asking.current;
    const lost = loses ? await lossCount(ids, loses) : 0;
    if (n !== asking.current) return; // a newer request replaced this one while the host answered
    if (lost > 0) setAsk({ which, ids, lost });
    else closeMany(ids, which);
  };
  const requestRef = useRef(request);
  requestRef.current = request;
  useEffect(() => registerCloseAllScope(scope, () => void requestRef.current('all', opts.current.front ?? '')), [scope]);

  const openMenu = (id: string, el: HTMLElement) => { anchor.current = el; setMenuFor(id); };
  const tabOf = (e: { target: EventTarget | null }): HTMLElement | null => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tab-close-id]') : null);
  const stripProps = {
    'data-tab-close-scope': scope,
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      const el = tabOf(e);
      const id = el?.dataset.tabCloseId;
      if (!el || !id) return;
      e.preventDefault();
      openMenu(id, el);
    },
    // A middle click closes the tab, as in every browser.
    onAuxClick: (e: MouseEvent<HTMLElement>) => {
      const id = tabOf(e)?.dataset.tabCloseId;
      if (e.button !== 1 || !id) return;
      e.preventDefault();
      opts.current.closeOne(id);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      const el = tabOf(e);
      const id = el?.dataset.tabCloseId;
      if (!el || !id || !isContextMenuKey(e)) return;
      e.preventDefault();
      openMenu(id, el);
    },
  };
  const tabAttrs = (id: string) => ({ 'data-tab-close-id': id });

  const closeAllKeys = keysFor('tabs.closeAll');
  const entriesFor = (pivot: string, withClose: boolean): MenuEntry[] => {
    const { tabs, front, closeKeys, extra } = opts.current;
    const can = closeManyRows(tabs, pivot);
    return menuModel([
      ...(withClose ? [{ kind: 'item' as const, id: 'close', label: C.close, ...(pivot === front && closeKeys ? { keys: closeKeys } : {}), onSelect: () => opts.current.closeOne(pivot) }] : []),
      { kind: 'item', id: 'close-others', label: C.closeOthers, disabled: !can.others, onSelect: () => void request('others', pivot) },
      ...(withClose ? [{ kind: 'item' as const, id: 'close-right', label: C.closeRight, disabled: !can.right, onSelect: () => void request('right', pivot) }] : []),
      { kind: 'item', id: 'close-all', label: C.closeAll, keys: closeAllKeys, disabled: !can.all, onSelect: () => void request('all', pivot) },
      ...(extra && extra.length > 0 ? [{ kind: 'separator' as const, id: 'extra-sep' }, ...extra] : []),
    ]);
  };
  const menuEntries = useMemo(() => (menuFor && o.tabs.some((t) => t.id === menuFor) ? entriesFor(menuFor, true) : []), [menuFor, o.tabs, o.front, o.extra]); // eslint-disable-line react-hooks/exhaustive-deps
  const moreEntries = useMemo(() => entriesFor(o.front ?? '', false), [o.tabs, o.front]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = ask?.ids.length ?? 0;
  const overlay: ReactNode = (
    <>
      {menuFor && menuEntries.length > 0 ? (
        <DropdownMenu label={C.menu} entries={menuEntries} anchorRef={anchor} open openOn="first" onOpenChange={(v) => { if (!v) setMenuFor(null); }} />
      ) : null}
      <Dialog open={ask !== null} onOpenChange={(v) => { if (!v) setAsk(null); }} initialFocusRef={go}
        title={C.confirmTitle(n, o.noun.one, o.noun.many)} description={ask && o.lossNote ? o.lossNote(ask.lost) : ''}>
        <DialogFooter data-tab-close-confirm={ask?.which} data-tab-close-count={n}>
          <Button variant="secondary" onClick={() => setAsk(null)}>{C.cancel}</Button>
          <Button variant="primary" ref={go} onClick={() => {
            const a = ask;
            setAsk(null);
            if (!a) return;
            // Tabs closed meanwhile are skipped; tabs opened meanwhile were never asked about.
            const still = new Set(opts.current.tabs.map((t) => t.id));
            const ids = a.ids.filter((id) => still.has(id));
            if (ids.length > 0) opts.current.closeMany(ids, a.which);
          }}>{C.confirmGo(ask?.which ?? 'all', n)}</Button>
        </DialogFooter>
      </Dialog>
    </>
  );

  // The visible way in: shown only with 2+ tabs. `data-strip-tail` makes the strips that measure their room count it.
  const more: ReactNode = o.tabs.length >= 2 ? (
    <span data-strip-tail className="flex shrink-0">
      <DropdownMenu label={C.more} entries={moreEntries} align="end" openOn="first" trigger={(p) => (
        <Tooltip label={C.more} side="bottom">
          <IconButton {...p} label={C.more} size="xs" variant="quiet" data-testid={o.moreTestId ?? 'tab-close-more'}><MoreIcon /></IconButton>
        </Tooltip>
      )} />
    </span>
  ) : null;

  return { stripProps, tabAttrs, openMenu, request, overlay, more, scope };
}
