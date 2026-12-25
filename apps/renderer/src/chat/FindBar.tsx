import { keysFor } from '#config';
import { hitShortcut } from '../keys/shortcuts';
import { formatShortcut } from '../lib/format';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SEARCH } from '@idx/protocol/config';
import { useActionsOr, useClientOr } from '../store/context';
import { Card, IconButton, Input, Tooltip } from '../ui';
import { FIND_AT_EVENT, type FindAt, type FindHit, findRanges, paintMatches } from './find';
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
 * ticket 2004: a long chat has only some of its rows on screen (`data-find-from`; absent = all of it). Then the host counts every stored
 * message, so there is one number for the whole chat, and stepping brings the match to the screen. `hits` null = still asking or failed.
 */
function useWholeChat(scope: RefObject<HTMLElement | null>, sessionId: string | null | undefined, query: string, version: unknown, mounts: number): { partial: boolean; long: boolean; hits: readonly FindHit[] | null; failed: boolean } {
  const client = useClientOr();
  const [partial, setPartial] = useState(false);
  useLayoutEffect(() => {
    setPartial(!!scope.current?.querySelector('[data-find-from]')?.getAttribute('data-find-from'));
  }, [scope, version, mounts]);
  const text = query.trim();
  const [found, setFound] = useState<{ key: string; hits: readonly FindHit[] | null } | null>(null);
  const key = `${sessionId ?? ''}\0${text}`;
  // Once asked for, a query keeps the host's number even when stepping brings the whole chat on screen.
  const asks = !!client && !!sessionId && text.length >= SEARCH.minQueryChars && (partial || found?.key === key);
  const count = Array.isArray(version) ? version.length : 0;
  useEffect(() => {
    if (!asks) return undefined;
    let live = true;
    const t = window.setTimeout(() => {
      client!.call('session.find', { sessionId: sessionId!, query: text }).then(
        (hits) => { if (live) setFound({ key, hits }); },
        () => { if (live) setFound({ key, hits: null }); },
      );
    }, SEARCH.find.debounceMs);
    return () => { live = false; window.clearTimeout(t); };
  }, [asks, client, sessionId, text, count]);
  const mine = found?.key === key ? found : null;
  const failed = mine !== null && mine.hits === null;
  return { partial, long: asks && !failed, hits: mine?.hits ?? null, failed };
}

/** Where a match number falls: which message, and which of its matches. */
function spot(hits: readonly FindHit[], at: number): { hit: FindHit; j: number } | null {
  let left = at;
  for (const hit of hits) {
    if (left < hit.n) return { hit, j: left };
    left -= hit.n;
  }
  return null;
}
const nodeOf = (m: Match): Node => ('range' in m ? m.range.startContainer : m.hidden.el);

/**
 * ⌘F in the transcript: one count for the whole chat, matches painted with the CSS Custom Highlight API so the DOM is never
 * rewritten. ↵ next, ⇧↵ previous, Esc closes. `version` re-runs the search when the transcript changes.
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
  const actions = useActionsOr();
  const { partial, long, hits, failed } = useWholeChat(scope, sessionId, query, version, mounts);
  const total = hits ? hits.reduce((sum, h) => sum + h.n, 0) : 0;
  // The place in the whole chat, kept as (message, match in it) so new replies do not move it. null = the newest match.
  const [place, setPlace] = useState<{ messageId: string; j: number } | null>(null);
  const placeAt = useMemo(() => {
    if (!hits || total === 0) return 0;
    if (!place) return total - 1;
    let before = 0;
    for (const h of hits) {
      if (h.messageId === place.messageId) return before + Math.min(place.j, h.n - 1);
      before += h.n;
    }
    return total - 1;
  }, [hits, total, place]);
  // Set by the transcript once the row of the match is on screen.
  const [aim, setAim] = useState<FindAt | null>(null);
  useEffect(() => {
    const root = scope.current;
    if (!root) return undefined;
    const on = (e: Event) => { setAim((e as CustomEvent<FindAt>).detail); };
    root.addEventListener(FIND_AT_EVENT, on);
    return () => root.removeEventListener(FIND_AT_EVENT, on);
  }, [scope]);
  const n = long ? total : matches.length;
  const index = long ? placeAt : n === 0 ? 0 : Math.min(at, n - 1);
  const aimed = long && aim ? matches.filter((m) => aim.rows.some((row) => row.contains(nodeOf(m)))) : null;
  const currentMatch = long ? aimed?.[Math.min(aim!.nth, aimed.length - 1)] : matches[index];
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
  // A long chat: the transcript is asked to bring the match's message first, when the reader asked and the host has counted.
  const wants = useRef(false);
  useEffect(() => {
    // Whole chat on screen: nothing to bring, and rows released later must not move the reader.
    if (!long && !partial) wants.current = false;
    if (!long || !hits || !wants.current) return;
    wants.current = false;
    const to = spot(hits, placeAt);
    if (to && actions && sessionId) void actions.findHere({ sessionId, messageId: to.hit.messageId, ts: to.hit.ts, hits, nth: to.j });
  }, [go, long, hits, placeAt]);
  useEffect(() => {
    if (go === 0 || !asked.current) return;
    if (currentMatch && 'hidden' in currentMatch) { currentMatch.hidden.open(); return; }
    // A long chat: the match is not on screen yet; the move waits for the transcript.
    if (long && !currentMatch) return;
    asked.current = false;
    const r = currentRef.current;
    if (r && revealMatch(r)) setShown((s) => s + 1);
    else r?.startContainer.parentElement?.scrollIntoView({ block: 'center' });
  }, [go, currentMatch]);
  useEffect(() => { if (shown > 0) currentRef.current?.startContainer.parentElement?.scrollIntoView({ block: 'center' }); }, [shown]);
  useEffect(() => () => paintMatches([], undefined), []);
  const step = (d: 1 | -1) => {
    if (n === 0) return;
    const next = (index + d + n) % n;
    if (long) {
      const to = spot(hits!, next)!;
      setPlace({ messageId: to.hit.messageId, j: to.j });
      wants.current = true;
    } else setAt(next);
    setAim(null);
    asked.current = true;
    setGo((g) => g + 1);
  };
  return (
    <Card variant="raised" padded={false} role="search" aria-label="Find in transcript" data-find-ignore
      className="absolute right-3 top-2 layer-float flex flex-col gap-1 p-1 shadow-menu">
      <div className="flex items-center gap-1">
      <Input ref={box} type="search" aria-label="Find in transcript" placeholder="Find" value={query} size="sm" className="w-find-input"
        onChange={(e) => { setQuery(e.target.value); setAt(0); setPlace(null); setAim(null); wants.current = true; asked.current = true; setGo((g) => g + 1); }}
        onKeyDown={(e) => {
          if (hitShortcut(e.nativeEvent, 'find.prev')) { e.preventDefault(); step(-1); }
          else if (hitShortcut(e.nativeEvent, 'find.next')) { e.preventDefault(); step(1); }
          else if (hitShortcut(e.nativeEvent, 'find.close')) { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <span role="status" className="min-w-find-count px-1 text-center text-xs tabular-nums text-muted-foreground">
        {!query.trim() || (long && !hits) ? '' : n === 0 ? 'No matches' : `${index + 1} of ${n}`}
      </span>
      <Tooltip label="Previous match" keys={keysFor('find.prev')}><IconButton label="Previous match" size="xs" variant="quiet" disabled={n === 0} onClick={() => step(-1)}><ChevronUp /></IconButton></Tooltip>
      <Tooltip label="Next match" keys={keysFor('find.next')}><IconButton label="Next match" size="xs" variant="quiet" disabled={n === 0} onClick={() => step(1)}><ChevronDown /></IconButton></Tooltip>
      <IconButton label={`Close find (${formatShortcut(keysFor('transcript.find'))} reopens)`} size="xs" variant="quiet" onClick={onClose}><X /></IconButton>
      </div>
      {failed ? <p className="px-1 text-xs text-muted-foreground">{SEARCH.find.failed}</p> : null}
    </Card>
  );
}
