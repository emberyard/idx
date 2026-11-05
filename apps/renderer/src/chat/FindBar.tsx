import { keysFor } from '#config';
import { formatShortcut } from '../lib/format';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconButton, Input, Tooltip } from '../ui';
import { findRanges, paintMatches } from './find';

/**
 * ⌘F in the transcript: matches in what is loaded (older pages load as you scroll up), painted with the CSS Custom
 * Highlight API so the DOM is never rewritten. ↵ next, ⇧↵ previous, Esc closes. `version` re-runs the search when
 * the transcript changes.
 */
export function FindBar({ scope, version, onClose }: { scope: RefObject<HTMLElement | null>; version: unknown; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  // Searched after the DOM commit (not during render), so the count is for what is on screen now, not for the previous update.
  const [ranges, setRanges] = useState<Range[]>([]);
  useLayoutEffect(() => { setRanges(scope.current ? findRanges(scope.current, query) : []); }, [scope, query, version]);
  const n = ranges.length;
  const index = n === 0 ? 0 : Math.min(at, n - 1);
  const current = ranges[index];
  // Painting follows the transcript (new text keeps its highlights); the VIEW moves only when the reader asks: a new query or Enter/next/previous
  // (`go`). Streamed text re-runs the search under the open bar and must never carry the reader back to the current match.
  const [go, setGo] = useState(0);
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => { paintMatches(ranges, current); }, [ranges, current]);
  useEffect(() => { if (go > 0) currentRef.current?.startContainer.parentElement?.scrollIntoView({ block: 'center' }); }, [go]);
  useEffect(() => () => paintMatches([], undefined), []);
  const step = (d: 1 | -1) => { if (n > 0) { setAt((index + d + n) % n); setGo((g) => g + 1); } };
  return (
    <div role="search" aria-label="Find in transcript" data-find-ignore
      className="absolute right-3 top-2 z-20 flex items-center gap-1 rounded-lg border border-border bg-popover p-1 shadow-menu">
      <Input ref={box} type="search" aria-label="Find in transcript" placeholder="Find" value={query} className="h-control-sm w-find-input text-sm"
        onChange={(e) => { setQuery(e.target.value); setAt(0); setGo((g) => g + 1); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <span role="status" className="min-w-find-count px-1 text-center text-xs tabular-nums text-muted-foreground">
        {query.trim() ? (n === 0 ? 'No matches' : `${index + 1} of ${n}`) : ''}
      </span>
      <Tooltip label="Previous match" keys={keysFor('find.prev')}><IconButton label="Previous match" size="xs" variant="ghost-muted" disabled={n === 0} onClick={() => step(-1)}><ChevronUp /></IconButton></Tooltip>
      <Tooltip label="Next match" keys={keysFor('find.next')}><IconButton label="Next match" size="xs" variant="ghost-muted" disabled={n === 0} onClick={() => step(1)}><ChevronDown /></IconButton></Tooltip>
      <IconButton label={`Close find (${formatShortcut(keysFor('transcript.find'))} reopens)`} size="xs" variant="ghost-muted" onClick={onClose}><X /></IconButton>
    </div>
  );
}
