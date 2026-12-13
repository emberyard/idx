import { keysFor } from '#config';
import { hitShortcut } from '../keys/shortcuts';
import { formatShortcut } from '../lib/format';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Card, IconButton, Input, Tooltip } from '../ui';
import { findRanges, paintMatches } from './find';
import { revealMatch } from '../ui/findReveal';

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
  // ticket 1713: a match inside a fold (a clamped long message, a closed panel) opens that fold first, then the view moves once it has re-rendered open.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (go === 0) return;
    const r = currentRef.current;
    if (r && revealMatch(r)) setShown((s) => s + 1);
    else r?.startContainer.parentElement?.scrollIntoView({ block: 'center' });
  }, [go]);
  useEffect(() => { if (shown > 0) currentRef.current?.startContainer.parentElement?.scrollIntoView({ block: 'center' }); }, [shown]);
  useEffect(() => () => paintMatches([], undefined), []);
  const step = (d: 1 | -1) => { if (n > 0) { setAt((index + d + n) % n); setGo((g) => g + 1); } };
  return (
    <Card variant="raised" padded={false} role="search" aria-label="Find in transcript" data-find-ignore
      className="absolute right-3 top-2 layer-float flex items-center gap-1 p-1 shadow-menu">
      <Input ref={box} type="search" aria-label="Find in transcript" placeholder="Find" value={query} size="sm" className="w-find-input"
        onChange={(e) => { setQuery(e.target.value); setAt(0); setGo((g) => g + 1); }}
        onKeyDown={(e) => {
          if (hitShortcut(e.nativeEvent, 'find.prev')) { e.preventDefault(); step(-1); }
          else if (hitShortcut(e.nativeEvent, 'find.next')) { e.preventDefault(); step(1); }
          else if (hitShortcut(e.nativeEvent, 'find.close')) { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <span role="status" className="min-w-find-count px-1 text-center text-xs tabular-nums text-muted-foreground">
        {query.trim() ? (n === 0 ? 'No matches' : `${index + 1} of ${n}`) : ''}
      </span>
      <Tooltip label="Previous match" keys={keysFor('find.prev')}><IconButton label="Previous match" size="xs" variant="quiet" disabled={n === 0} onClick={() => step(-1)}><ChevronUp /></IconButton></Tooltip>
      <Tooltip label="Next match" keys={keysFor('find.next')}><IconButton label="Next match" size="xs" variant="quiet" disabled={n === 0} onClick={() => step(1)}><ChevronDown /></IconButton></Tooltip>
      <IconButton label={`Close find (${formatShortcut(keysFor('transcript.find'))} reopens)`} size="xs" variant="quiet" onClick={onClose}><X /></IconButton>
    </Card>
  );
}
