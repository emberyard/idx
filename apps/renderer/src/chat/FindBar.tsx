import { keysFor } from '#config';
import { hitShortcut } from '../keys/shortcuts';
import { formatShortcut } from '../lib/format';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SEARCH } from '@idx/protocol/config';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { useActionsOr, useClientOr } from '../store/context';
import { Button, Card, IconButton, Input, Tooltip } from '../ui';
import { findRanges, paintMatches } from './find';
import { closedFoldsStore, type HiddenMatch, hiddenMatches, revealMatch } from '../ui/findReveal';

/** ticket 1718: a match in the page (a range) or in text a closed fold holds (opened when the reader steps to it). */
type Match = { range: Range } | { hidden: HiddenMatch };

/** The page's matches and the closed folds' matches in document order (both lists are already sorted: one merge). */
function mergeMatches(ranges: Range[], hidden: HiddenMatch[]): Match[] {
  const out: Match[] = [];
  let i = 0;
  let j = 0;
  while (i < ranges.length || j < hidden.length) {
    // A fold's matches sort after the page text inside its box (the part already showing) and before what follows the box.
    if (j >= hidden.length || (i < ranges.length && ranges[i]!.compareBoundaryPoints(Range.START_TO_START, hidden[j]!.at) <= 0)) out.push({ range: ranges[i++]! });
    else out.push({ hidden: hidden[j++]! });
  }
  return out;
}

/**
 * ticket 1936: only the newest rows of a long chat are on screen. The messages before them are asked of the host's index, and the newest
 * one not shown yet opens with "Show". The transcript says where the screen starts (`data-find-from`; absent = the whole chat is on it).
 */
function useOlderMatches(scope: RefObject<HTMLElement | null>, sessionId: string | null | undefined, query: string, version: unknown, mounts: number): { line: string; show?: () => void } | null {
  const client = useClientOr();
  const actions = useActionsOr();
  const [from, setFrom] = useState<number | null>(null);
  // ticket 1975: set only while an old part of a long chat is on screen: where it ends.
  const [to, setTo] = useState<number | null>(null);
  useLayoutEffect(() => {
    const log = scope.current?.querySelector('[data-find-from]');
    const at = log?.getAttribute('data-find-from');
    const until = log?.getAttribute('data-find-to');
    setFrom(at ? Number(at) : null);
    setTo(until ? Number(until) : null);
  }, [scope, version, mounts]);
  const text = query.trim();
  const asks = !!client && !!sessionId && from !== null && text.length >= SEARCH.minQueryChars;
  const [found, setFound] = useState<{ text: string; sessionId: string; hits: readonly SessionSearchHit[] | null } | null>(null);
  useEffect(() => {
    if (!asks) return undefined;
    let live = true;
    const t = window.setTimeout(() => {
      client!.call('session.search', { query: text, sessionId: sessionId!, limit: SEARCH.maxLimit }).then(
        (hits) => { if (live) setFound({ text, sessionId: sessionId!, hits: [...hits].sort((a, b) => b.ts - a.ts) }); },
        () => { if (live) setFound({ text, sessionId: sessionId!, hits: null }); },
      );
    }, SEARCH.find.debounceMs);
    return () => { live = false; window.clearTimeout(t); };
  }, [asks, client, sessionId, text]);
  if (!asks || !found || found.text !== text || found.sessionId !== sessionId) return null;
  if (!found.hits) return { line: SEARCH.find.failed };
  const earlier = found.hits.filter((h) => h.ts < from! || (to !== null && h.ts > to));
  const next = earlier[0];
  if (!next) return { line: SEARCH.find.none };
  return {
    line: (to === null ? SEARCH.find.older : SEARCH.find.offScreen)(earlier.length, found.hits.length >= SEARCH.maxLimit),
    ...(actions ? { show: () => { void actions.revealHere({ sessionId: sessionId!, messageId: next.messageId, ts: next.ts, term: text }); } } : {}),
  };
}

/**
 * ⌘F in the transcript: matches in what is loaded (older pages load as you scroll up), painted with the CSS Custom
 * Highlight API so the DOM is never rewritten. ↵ next, ⇧↵ previous, Esc closes. `version` re-runs the search when
 * the transcript changes.
 */
export function FindBar({ scope, version, sessionId, onClose }: { scope: RefObject<HTMLElement | null>; version: unknown; sessionId?: string | null | undefined; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  // Searched after the DOM commit (not during render), so the count is for what is on screen now, not for the previous update.
  // ticket 1718: closed folds are counted from their stored text; the count changes when a fold registers or leaves (`folds`).
  const folds = useSyncExternalStore(closedFoldsStore.subscribe, closedFoldsStore.version);
  const [matches, setMatches] = useState<Match[]>([]);
  // ticket 1936: rows mounted or released without a new message (an earlier match shown, "Show earlier") are searched too.
  const [mounts, setMounts] = useState(0);
  useEffect(() => {
    const root = scope.current;
    if (!root || typeof MutationObserver === 'undefined') return undefined;
    let frame = 0;
    const seen = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; setMounts((m) => m + 1); }); });
    seen.observe(root, { childList: true, subtree: true });
    return () => { seen.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [scope]);
  useLayoutEffect(() => {
    const root = scope.current;
    if (!root) { setMatches([]); return; }
    setMatches(mergeMatches(findRanges(root, query), hiddenMatches(root, query)));
  }, [scope, query, version, folds, mounts]);
  const older = useOlderMatches(scope, sessionId, query, version, mounts);
  const n = matches.length;
  const index = n === 0 ? 0 : Math.min(at, n - 1);
  const currentMatch = matches[index];
  const current = currentMatch && 'range' in currentMatch ? currentMatch.range : undefined;
  const ranges = useMemo(() => matches.flatMap((m) => ('range' in m ? [m.range] : [])), [matches]);
  // Painting follows the transcript (new text keeps its highlights); the VIEW moves only when the reader asks: a new query or Enter/next/previous
  // (`go`). Streamed text re-runs the search under the open bar and must never carry the reader back to the current match.
  const [go, setGo] = useState(0);
  const asked = useRef(false);
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => { paintMatches(ranges, current); }, [ranges, current]);
  // ticket 1713: a match inside a fold (a clamped long message, a closed panel) opens that fold first, then the view moves once it has re-rendered open.
  // ticket 1718: a match in text a closed fold holds opens ONLY that fold (and, one pass later, the fold inside it); the pass repeats until the match is
  // a real range in the page, then the view moves. Folds opened stay open.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (go === 0 || !asked.current) return;
    if (currentMatch && 'hidden' in currentMatch) { currentMatch.hidden.open(); return; }
    asked.current = false;
    const r = currentRef.current;
    if (r && revealMatch(r)) setShown((s) => s + 1);
    else r?.startContainer.parentElement?.scrollIntoView({ block: 'center' });
  }, [go, currentMatch]);
  useEffect(() => { if (shown > 0) currentRef.current?.startContainer.parentElement?.scrollIntoView({ block: 'center' }); }, [shown]);
  useEffect(() => () => paintMatches([], undefined), []);
  const step = (d: 1 | -1) => { if (n > 0) { setAt((index + d + n) % n); asked.current = true; setGo((g) => g + 1); } };
  return (
    <Card variant="raised" padded={false} role="search" aria-label="Find in transcript" data-find-ignore
      className="absolute right-3 top-2 layer-float flex flex-col gap-1 p-1 shadow-menu">
      <div className="flex items-center gap-1">
      <Input ref={box} type="search" aria-label="Find in transcript" placeholder="Find" value={query} size="sm" className="w-find-input"
        onChange={(e) => { setQuery(e.target.value); setAt(0); asked.current = true; setGo((g) => g + 1); }}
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
      </div>
      {older ? (
        <div data-testid="find-older" className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
          <span>{older.line}</span>
          {older.show ? <Button size="sm" variant="quiet" data-testid="find-older-show" onClick={older.show}>{SEARCH.find.open}</Button> : null}
        </div>
      ) : null}
    </Card>
  );
}
