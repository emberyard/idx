import { keysFor, RENDERER } from '#config';
import { X } from 'lucide-react';
import { useState } from 'react';
import { formatShortcut } from '../lib/format';
import { IconButton } from '../ui';

const KEY = RENDERER.storage.windowsTipDismissed;
function readDismissed(): boolean {
  try { return localStorage.getItem(KEY) !== null; } catch { return false; }
}

/**
 * ticket 61 first-run tip: windows and pop-outs are the app's least discoverable power. Three lines at the foot of the
 * sidebar until dismissed once (remembered for every window). Quiet: no colour, no motion beyond the sidebar's own.
 */
export function WindowsTip() {
  const [dismissed, setDismissed] = useState(readDismissed);
  if (dismissed) return null;
  const dismiss = () => {
    try { localStorage.setItem(KEY, String(Date.now())); } catch { /* hidden for this window only */ }
    setDismissed(true);
  };
  return (
    <aside aria-label="Tip: windows" className="relative mx-2 mb-2 rounded-lg border border-sidebar-border bg-sidebar-row-hover px-3 py-2.5 pr-8 text-xs text-sidebar-muted-foreground">
      <p className="mb-1 font-medium text-sidebar-foreground">Use more than one window</p>
      <ul className="flex flex-col gap-0.5">
        <li>Hover a project or chat: Open in new window, or drag it out</li>
        <li>{formatShortcut(keysFor('view.popOut'))} pops out a chat or terminal</li>
        <li>{formatShortcut(keysFor('view.dockBack'))} docks it back</li>
      </ul>
      <IconButton label="Dismiss tip" size="xs" variant="ghost-muted" className="absolute right-1.5 top-1.5" onClick={dismiss}><X /></IconButton>
    </aside>
  );
}
