import { keysFor } from '#config';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BrowserTab } from '../host/preload';
import { formatShortcut } from '../lib/format';
import { IconButton, Input } from '../ui';

/** ticket 65 find in page (⌘F while the page or panel has focus): Enter next, ⇧Enter previous, Esc closes. */
export function BrowserFindBar({ tab, focusNonce, onFind, onClose }: {
  tab: BrowserTab; focusNonce: number;
  onFind: (text: string, forward: boolean, next: boolean) => void; onClose: () => void;
}) {
  const [text, setText] = useState(tab.find?.text ?? '');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, [focusNonce]);
  const f = tab.find;
  return (
    <div role="search" aria-label="Find in page" className="flex min-w-0 items-center gap-1 border-b border-border px-2 pb-2">
      <Input ref={ref} aria-label="Find in page" value={text} placeholder="Find in page" className="min-w-0 w-auto flex-1"
        onChange={(e) => { setText(e.target.value); onFind(e.target.value, true, false); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (text) onFind(text, !e.shiftKey, true); }
          else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        }} />
      <span role="status" className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground">{f && text ? `${f.active}/${f.matches}` : ''}</span>
      <IconButton label={`Previous match (${formatShortcut(keysFor('find.prev'))})`} size="xs" variant="quiet" disabled={!text} onClick={() => onFind(text, false, true)}><ChevronUp /></IconButton>
      <IconButton label={`Next match (${formatShortcut(keysFor('find.next'))})`} size="xs" variant="quiet" disabled={!text} onClick={() => onFind(text, true, true)}><ChevronDown /></IconButton>
      <IconButton label="Close find" size="xs" variant="quiet" onClick={onClose}><X /></IconButton>
    </div>
  );
}
