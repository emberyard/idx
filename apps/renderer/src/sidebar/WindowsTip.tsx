import { keysFor, LAYOUT, RENDERER } from '#config';
import { ChevronRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { IconButton } from '../ui';

const KEY = RENDERER.storage.windowsTipDismissed;
const COLLAPSED_KEY = RENDERER.storage.windowsTipCollapsed;
const SEEN_KEY = RENDERER.storage.windowsTipSeen;
/** When this window's page loaded: a tip first seen before it was seen in an earlier window or launch. */
const PAGE_START = Date.now();
/** ticket 879: a tip shows once. It is gone when dismissed, or when it was already on screen in an earlier window or launch. */
function readDismissed(): boolean {
  try {
    if (localStorage.getItem(KEY) !== null) return true;
    const seen = Number(localStorage.getItem(SEEN_KEY));
    return Number.isFinite(seen) && seen > 0 && seen < PAGE_START;
  } catch { return false; }
}
/** The user's own choice ('open' | 'closed'), or null when they never touched it. */
function readChoice(): 'open' | 'closed' | null {
  try { const v = localStorage.getItem(COLLAPSED_KEY); return v === 'open' || v === 'closed' ? v : null; } catch { return null; }
}

/**
 * ticket 61 first-run tip: windows and pop-outs are the app's least discoverable power. Three lines at the foot of the
 * sidebar until dismissed once (remembered for every window); ticket 879: and never past the first launch it was shown in. Quiet: no colour, no motion beyond the sidebar's own.
 * ticket 204: its title row collapses the body (a short window starts collapsed; once the user chooses, that choice stays).
 */
export function WindowsTip() {
  const [dismissed, setDismissed] = useState(readDismissed);
  const [choice, setChoice] = useState(readChoice);
  const [short, setShort] = useState(() => window.innerHeight < LAYOUT.windowsTipMinHeight);
  useEffect(() => {
    const on = () => setShort(window.innerHeight < LAYOUT.windowsTipMinHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useEffect(() => {
    if (dismissed) return;
    try { if (localStorage.getItem(SEEN_KEY) === null) localStorage.setItem(SEEN_KEY, String(Date.now())); } catch { /* shown again next time */ }
  }, [dismissed]);
  if (dismissed) return null;
  const collapsed = choice === null ? short : choice === 'closed';
  const dismiss = () => {
    try { localStorage.setItem(KEY, String(Date.now())); } catch { /* hidden for this window only */ }
    setDismissed(true);
  };
  const toggle = () => {
    const next = collapsed ? 'open' : 'closed';
    try { localStorage.setItem(COLLAPSED_KEY, next); } catch { /* this window only */ }
    setChoice(next);
  };
  return (
    <aside aria-label="Tip: windows" className="relative mx-2 mb-2 rounded-lg border border-sidebar-border bg-sidebar-row-hover text-xs text-sidebar-muted-foreground">
      <button type="button" aria-expanded={!collapsed} aria-controls="windows-tip-body" onClick={toggle}
        className="flex w-full items-center gap-1 rounded-lg py-2 pl-2 pr-8 text-left font-medium text-sidebar-foreground transition-quick hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 text-sidebar-muted-foreground transition-quick', !collapsed && 'rotate-90')} />
        Use more than one window
      </button>
      {collapsed ? null : (
        <ul id="windows-tip-body" className="flex flex-col gap-0.5 px-3 pb-2.5">
          <li>Row menu (⋯) or right-click: Open in new window. Or drag a row out</li>
          <li>{formatShortcut(keysFor('view.popOut'))} pops out a chat or terminal</li>
          <li>{formatShortcut(keysFor('view.dockBack'))} docks it back</li>
        </ul>
      )}
      <IconButton label="Dismiss tip" size="xs" variant="ghost-muted" className="absolute right-1.5 top-1" onClick={dismiss}><X /></IconButton>
    </aside>
  );
}
