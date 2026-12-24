import { QUOTE } from '#config';
import { Copy, TextQuote } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShortcuts } from '../keys/shortcuts';
import { copyText } from '../lib/clipboard';
import { useActions, useIdx } from '../store/context';
import { Button, DropdownMenu, toast } from '../ui';

const SOURCE = '[data-quote-source]';

/** The selected text, when both ends of the selection are inside replies of `root`. */
export function quotableSelection(root: HTMLElement | null): { text: string; range: Range } | null {
  const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (!root || !sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const inReply = (n: Node | null): boolean => {
    const el = n instanceof Element ? n : n?.parentElement;
    return !!el && root.contains(el) && el.closest(SOURCE) !== null;
  };
  const text = sel.toString().trim();
  return text && inReply(sel.anchorNode) && inReply(sel.focusNode) ? { text, range: sel.getRangeAt(0) } : null;
}

/**
 * ticket 1879: select text in a reply and a small Quote button appears by it; the right-click menu and the key do the same. Nothing here
 * takes focus or touches the selection while it is made, so dragging and ⌘C work as before.
 */
export function QuoteSelection({ scroller, sessionId, focused, label = QUOTE.button, onQuote }: { scroller: RefObject<HTMLElement | null>; sessionId: string; focused: boolean; /** ticket 1899: the file viewer's button ("Ask about this") and what it does with the selection, in place of a quote. */ label?: string; onQuote?: (text: string, range: Range) => void }) {
  const actions = useActions();
  // ticket 1933: a search brought the person here from another chat: the words can go back into that chat's box.
  const back = useIdx((s) => (!onQuote && s.revealedFrom?.to === sessionId ? s.sessions[s.revealedFrom.from] : undefined));
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const dragging = useRef(false);

  const place = useCallback(() => {
    const hit = dragging.current ? null : quotableSelection(scroller.current);
    if (!hit) { setAt(null); return; }
    const rects = hit.range.getClientRects?.();
    const box = rects && rects.length > 0 ? rects[rects.length - 1]! : hit.range.getBoundingClientRect?.();
    setAt({ x: box?.right ?? 0, y: box?.bottom ?? 0 });
  }, [scroller]);

  useEffect(() => {
    const root = scroller.current;
    const down = (e: PointerEvent) => { if (e.button === 0 && root?.contains(e.target as Node)) { dragging.current = true; setAt(null); } };
    const up = () => { if (!dragging.current) return; dragging.current = false; place(); };
    const context = (e: MouseEvent) => {
      const hit = quotableSelection(root);
      if (!hit || !(e.target instanceof Element) || !e.target.closest(SOURCE)) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, text: hit.text });
    };
    document.addEventListener('selectionchange', place);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    root?.addEventListener('contextmenu', context);
    root?.addEventListener('scroll', place, { passive: true });
    return () => {
      document.removeEventListener('selectionchange', place);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      root?.removeEventListener('contextmenu', context);
      root?.removeEventListener('scroll', place);
    };
  }, [place, scroller, sessionId]);

  const quote = (text: string) => {
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).cloneRange() : null;
    setAt(null); setMenu(null); window.getSelection()?.removeAllRanges();
    if (onQuote && range) onQuote(text, range); else actions.quoteInComposer(sessionId, text);
  };
  const quoteBack = (text: string) => {
    if (!back) return;
    setAt(null); setMenu(null); window.getSelection()?.removeAllRanges();
    // The box of that chat is on screen first: a quote is taken by the box that holds its chat.
    void Promise.resolve(actions.openChat(back.projectId, back.id)).then(() => { setTimeout(() => actions.quoteInComposer(back.id, text), 0); });
  };
  useShortcuts({
    'transcript.quote': () => {
      const hit = quotableSelection(scroller.current);
      if (hit) quote(hit.text); else toast({ title: QUOTE.nothing });
    },
  }, focused);

  return createPortal(
    <>
      {at && !menu ? (
        <div className="fixed layer-overlay rounded-md shadow-menu" style={{ left: Math.max(0, Math.min(at.x, window.innerWidth - (back ? 248 : 96))), top: Math.min(at.y + QUOTE.gap, window.innerHeight - 40) }}>
          {/* The press must not move focus or drop the selection. */}
          <Button size="sm" variant="secondary" data-testid="quote-button" onMouseDown={(e) => e.preventDefault()}
            onClick={() => { const hit = quotableSelection(scroller.current); if (hit) quote(hit.text); }}>
            <TextQuote aria-hidden className="size-icon-sm" />{label}
          </Button>
          {back ? (
            <Button size="sm" variant="secondary" data-testid="quote-back-button" onMouseDown={(e) => e.preventDefault()}
              onClick={() => { const hit = quotableSelection(scroller.current); if (hit) quoteBack(hit.text); }}>
              {QUOTE.back}
            </Button>
          ) : null}
        </div>
      ) : null}
      {menu ? (
        <>
          <span ref={anchor} aria-hidden className="fixed size-0" style={{ left: menu.x, top: menu.y }} />
          <DropdownMenu label={QUOTE.menuLabel} anchorRef={anchor} open onOpenChange={(o) => { if (!o) setMenu(null); }} entries={[
            { kind: 'item', id: 'quote', label: onQuote ? label : QUOTE.menuQuote, icon: TextQuote, onSelect: () => quote(menu.text) },
            ...(back ? [{ kind: 'item' as const, id: 'quote-back', label: QUOTE.back, icon: TextQuote, onSelect: () => quoteBack(menu.text) }] : []),
            { kind: 'item', id: 'copy-selection', label: QUOTE.menuCopy, icon: Copy, onSelect: () => void copyText(menu.text, QUOTE.copied) },
          ]} />
        </>
      ) : null}
    </>,
    document.body,
  );
}
