import { useEffect, useRef, useState } from 'react';
import { DropdownMenu } from '../ui';
import { redactUrl } from './classify';
import { useLinkMenuEntries } from './LinkParts';
import { openLink } from './openLink';

/*
 * ticket 294: links in terminals. xterm draws them on a canvas, so there is no element to hang a menu on: the terminal
 * registry reports the link under the pointer, and a right-click on a terminal while one is under it opens the same
 * menu every other link has. A plain click follows the setting, ⌘-click the other way.
 */

let hovered: string | null = null;
export const setHoveredTerminalLink = (url: string | null): void => { hovered = url; };

/** What the terminal registry calls when a link is clicked. */
export const openTerminalLink = (url: string, otherWay: boolean): void => openLink(url, { how: otherWay ? 'other' : 'setting' });

export function TerminalLinkMenu() {
  const [at, setAt] = useState<{ url: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const onContext = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target : null;
      if (!hovered || !target?.closest('.xterm')) return;
      e.preventDefault();
      e.stopPropagation();
      setAt({ url: hovered, x: e.clientX, y: e.clientY });
    };
    document.addEventListener('contextmenu', onContext, true);
    return () => document.removeEventListener('contextmenu', onContext, true);
  }, []);
  return at ? <TerminalLinkMenuAt url={at.url} x={at.x} y={at.y} onClose={() => setAt(null)} /> : null;
}

function TerminalLinkMenuAt({ url, x, y, onClose }: { url: string; x: number; y: number; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const entries = useLinkMenuEntries(url, undefined);
  return (
    <>
      <span ref={anchor} aria-hidden data-terminal-link-anchor style={{ position: 'fixed', left: x, top: y, width: 1, height: 1 }} />
      <DropdownMenu label={redactUrl(url)} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) onClose(); }} />
    </>
  );
}
