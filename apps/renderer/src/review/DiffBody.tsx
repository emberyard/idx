import { LISTS } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { Plus } from 'lucide-react';
import { type Ref, type KeyboardEvent, type ReactNode, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { formatBytes } from '../lib/format';
import { Button } from '../ui';
import { diffNum, diffTone } from '../panel/DiffLines';
import { BodyContext, type BodyCtx, useBody } from './ctx';
import { CommentBox, Pin, ThreadRow } from './CommentBox';
import { VIEW } from './config';
import { type Flat, type Row, lineAnchor, onlyHunk, rowAt, type Side } from './flatten';
import { FileHeader, HunkHeader } from './HunkHeader';

const C = REVIEW.copy;
const cursorRing = 'outline-2 -outline-offset-2 outline-focus';

export interface DiffBodyHandle {
  scrollToKey: (key: string) => void;
  scrollToFile: (path: string) => void;
}

/** The "+" in the pin slot, all of the slot and one line tall: appears on hover or focus, starts a comment on this line (drag down the gutter for a range). */
function AddSlot({ path, side, line, hunkHash, pins, sign = '' }: { path: string; side: Side; line: number | null; hunkHash: string; pins: readonly import('../host/rpc').ReviewComment[]; /** ticket 2034: the line's +/− stands in the same slot; the button covers it. */ sign?: string }) {
  const b = useBody();
  return (
    <span style={{ width: VIEW.pinSlot, height: VIEW.rowPx.line }} className="relative inline-grid shrink-0 place-items-center self-start">
      {sign && pins.length === 0 ? <span aria-hidden data-diff-sign="" data-reveal-rest="" className={cn('pointer-events-none absolute', sign === '+' ? 'text-success-foreground' : 'text-diff-del')}>{sign}</span> : null}
      {pins.length > 0 ? <Pin comment={pins[0]!} /> : line === null ? null : (
        <button type="button" data-testid="comment-add" aria-label={`Comment on line ${line}`} tabIndex={-1}
          onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); b.act.startDrag({ path, side, line, hunkHash }); }}
          onPointerEnter={() => b.act.extendDrag({ path, side, line })}
          onClick={(e) => { e.stopPropagation(); if (e.detail === 0) b.act.comment({ path, side, line, hunkHash }); }}
          className="group/add grid size-full place-items-center rounded-sm text-muted-foreground hover:bg-overlay-hover hover:text-foreground focus-ring">
          <Plus data-reveal="" aria-hidden className="size-icon-sm transition-quick" />
        </button>
      )}
    </span>
  );
}

const inRange = (b: BodyCtx, path: string, side: Side, no: number | null): boolean => {
  const d = b.dragRange;
  if (!d || no === null || d.path !== path || d.side !== side) return false;
  return no >= Math.min(d.from, d.to) && no <= Math.max(d.from, d.to);
};

function LineRow({ row, cursor }: { row: Extract<Row, { t: 'line' }>; cursor: boolean }) {
  const b = useBody();
  const l = row.line;
  const a = lineAnchor(l);
  const picked = !!a && !!b.picked && b.picked.path === row.fm.file.path && b.picked.side === a.side && b.picked.line === a.line;
  const dragging = !!a && inRange(b, row.fm.path, a.side, a.line);
  return (
    <div data-testid="diff-row" data-kind={l.kind} data-cursor={cursor || undefined} aria-selected={picked || undefined} style={{ height: row.h, width: b.contentW }}
      onClick={() => { b.act.setCursor(row.key); if (a) b.act.pickLine({ path: row.fm.file.path, side: a.side, line: a.line }); }}
      data-reveal-group="" data-reveal-on={cursor ? '' : undefined} className={cn('relative flex cursor-pointer type-code text-foreground', diffTone[l.kind], dragging && 'bg-overlay-selected', (cursor || picked) && cursorRing)}>
      <div className="sticky left-0 layer-raised flex shrink-0 bg-background">
        <div className={cn('flex shrink-0 items-start', l.kind === 'add' ? 'bg-diff-add-surface' : l.kind === 'del' ? 'bg-diff-del-surface' : '')}>
          {/* ticket 2034: one number (the new file's; a removed line keeps its old one), then the sign. */}
          <span className={cn(diffNum, 'text-subtle-foreground')}>{l.newNo ?? l.oldNo ?? ''}</span>
          <AddSlot path={row.fm.path} side={a?.side ?? 'new'} line={a?.line ?? null} hunkHash={row.hunk.hash} pins={row.pins} sign={l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''} />
        </div>
      </div>
      <span className={cn('min-w-0 flex-1 pr-2', b.wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre')}>{l.text}</span>
    </div>
  );
}

function Half({ row, line, side }: { row: Extract<Row, { t: 'split' }>; line: import('../panel/diff').DiffLine | null; side: Side }) {
  const b = useBody();
  if (!line) return <div className="min-w-0 flex-1 bg-well-raised" />;
  const no = side === 'old' ? line.oldNo : line.newNo;
  // A context line shows on both halves; it is commented on the new side only.
  const commentable = side === 'old' ? line.kind === 'del' : line.kind !== 'del';
  const pins = side === 'old' ? row.pinsL : row.pinsR;
  return (
    <div data-testid="split-cell" data-kind={line.kind} className={cn('flex min-w-0 flex-1 overflow-hidden', diffTone[line.kind], commentable && inRange(b, row.fm.path, side, no) && 'bg-overlay-selected')}>
      <AddSlot path={row.fm.path} side={side} line={commentable ? no : null} hunkHash={row.hunk.hash} pins={commentable ? pins : []} />
      <span className={cn(diffNum, 'text-subtle-foreground')}>{no ?? ''}</span>
      <span className={cn('min-w-0 flex-1 pr-2', b.wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre')}>{line.text}</span>
    </div>
  );
}

function SplitRow({ row, cursor }: { row: Extract<Row, { t: 'split' }>; cursor: boolean }) {
  const b = useBody();
  return (
    <div data-testid="split-row" data-cursor={cursor || undefined} style={{ height: row.h, width: b.contentW }}
      onClick={() => b.act.setCursor(row.key)}
      data-reveal-group="" className={cn('relative flex type-code text-foreground', cursor && cursorRing)}>
      <Half row={row} line={row.left} side="old" />
      <Half row={row} line={row.right} side="new" />
    </div>
  );
}

const noteBase = 'flex h-full items-center gap-2 bg-well-raised pl-3 type-meta text-well-muted';

function NoteRow({ row }: { row: Extract<Row, { t: 'note' }> }) {
  const b = useBody();
  const patch = row.fm.file.patch.trim();
  const style = { width: b.viewportW };
  if (row.kind === 'binary') {
    const [from, to] = patch.split('→').map((s) => s.trim());
    const size = row.fm.file.size;
    return <div data-testid="note-binary" style={style} className={noteBase}>{from && to ? C.binary(from, to) : size !== undefined ? `Binary file · ${formatBytes(size)}` : 'Binary file'}</div>;
  }
  if (row.kind === 'large') {
    return (
      <div data-testid="note-large" style={style} className={noteBase}>
        <span>{patch ? C.tooLarge(patch) : row.fm.file.size !== undefined ? C.tooLarge(formatBytes(row.fm.file.size)) : 'Too large to show'}</span>
        <Button size="xs" variant="quiet" onClick={() => b.act.openEditor(row.fm.path)}>{C.openInEditor}</Button>
      </div>
    );
  }
  if (row.kind === 'empty') return <div style={style} className={noteBase}>{row.text}</div>;
  const show = row.kind === 'generated' ? () => b.act.showGenerated(row.fm.path) : () => b.act.showAll(row.fm.path);
  return (
    <button type="button" data-testid={row.kind === 'generated' ? 'note-generated' : 'note-showall'} style={style} onClick={show}
      className={cn(noteBase, 'w-full text-left hover:bg-overlay-hover focus-ring-inset')}>{row.text}</button>
  );
}

const RowView = memo(function RowView({ row, cursor }: { row: Row; cursor: boolean }): ReactNode {
  const b = useBody();
  switch (row.t) {
    case 'gap': return null;
    case 'file': return <div style={{ width: b.viewportW }} className="sticky left-0 h-full"><FileHeader fm={row.fm} collapsed={row.collapsed} cursor={cursor} /></div>;
    case 'hunk': return <HunkHeader fm={row.fm} hunk={row.hunk} accepted={row.accepted} reverted={row.reverted} cursor={cursor} />;
    case 'line': return <LineRow row={row} cursor={cursor} />;
    case 'split': return <SplitRow row={row} cursor={cursor} />;
    case 'fold':
      return (
        <button type="button" data-testid="fold-row" style={{ width: b.viewportW }} onClick={() => b.act.toggleFold(row.id)}
          className="sticky left-0 flex h-full items-center bg-well-raised pl-3 text-left type-meta text-well-muted hover:bg-overlay-hover focus-ring-inset">{C.unchangedLines(row.count)}</button>
      );
    case 'note': return <div className="sticky left-0 h-full" style={{ width: b.viewportW }}><NoteRow row={row} /></div>;
    case 'thread': return <div className="sticky left-0 h-full" style={{ width: b.viewportW }}><ThreadRow comment={row.comment} /></div>;
    case 'draft': return <div className="sticky left-0 h-full" style={{ width: b.viewportW }}><CommentBox target={row.target} /></div>;
  }
});

const navigable = (r: Row): boolean => r.t === 'file' || r.t === 'hunk' || r.t === 'line' || r.t === 'split';
const typing = (el: EventTarget | null): boolean => el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

export interface DiffBodyProps {
  flat: Flat;
  ctx: BodyCtx;
  setViewport: (w: number) => void;
  /** The measured width of one code character, px. */
  setCharWidth?: (px: number) => void;
  onSend: () => void;
  canSend: boolean;
  handle?: Ref<DiffBodyHandle>;
  dim?: boolean;
  label: string;
}

/**
 * The stacked diff of every file as ONE virtual list over flattened rows (file header, hunk header, line, fold, note, comment). Row heights are fixed
 * (20 per line; a wrapped line is estimated from the view's one measured character width), so nothing is measured per line and nothing jumps. A
 * pinned header names the file under the top edge. Keys work only while focus is inside the body and never while typing (spec 3 "Accept and revert").
 */
const PROBE = 'M'.repeat(VIEW.probeChars);

export function DiffBody({ flat, ctx, setViewport, setCharWidth, onSend, canSend, handle, dim = false, label }: DiffBodyProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [view, setView] = useState<{ h: number }>({ h: LISTS.fallbackViewportPx });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = (): void => {
      if (el.clientHeight > 0) setView({ h: el.clientHeight });
      if (el.clientWidth > 0) setViewport(el.clientWidth);
      const w = probe.current?.getBoundingClientRect().width ?? 0;
      if (w > 0 && setCharWidth) setCharWidth(w / VIEW.probeChars);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [setViewport, setCharWidth]);
  const frame = useRef(0);
  const onScroll = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; setScrollTop(scroller.current?.scrollTop ?? 0); setScrollLeft(scroller.current?.scrollLeft ?? 0); });
  }, []);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);

  const { rows, offsets, total } = flat;
  const scrollToIndex = useCallback((i: number, how: 'start' | 'nearest'): void => {
    const el = scroller.current;
    if (!el || i < 0 || i >= rows.length) return;
    const top = offsets[i]!;
    const bottom = top + rows[i]!.h;
    const h = el.clientHeight || view.h;
    if (how === 'start') el.scrollTop = top;
    else if (top - VIEW.rowPx.file < el.scrollTop) el.scrollTop = Math.max(0, top - VIEW.rowPx.file);
    else if (bottom > el.scrollTop + h) el.scrollTop = bottom - h;
    setScrollTop(el.scrollTop);
  }, [rows, offsets, view.h]);
  useImperativeHandle(handle, () => ({
    scrollToKey(key) { const i = rows.findIndex((r) => r.key === key); scrollToIndex(i, 'nearest'); },
    scrollToFile(path) { const i = flat.fileRow.get(path); if (i !== undefined) scrollToIndex(i, 'start'); },
  }), [rows, flat.fileRow, scrollToIndex]);

  const top = Math.max(0, scrollTop - VIEW.overscanPx);
  const start = rows.length ? rowAt(offsets, top) : 0;
  const end = rows.length ? Math.min(rows.length, rowAt(offsets, scrollTop + view.h + VIEW.overscanPx) + 1) : 0;
  const first = rows.length ? rows[rowAt(offsets, scrollTop)] : undefined;
  const headIdx = first && 'fm' in first ? flat.fileRow.get(first.fm.path) : undefined;
  // The pinned header shows only once the file's own header has scrolled off, never over it.
  const pinned = first && 'fm' in first && first.t !== 'file' && headIdx !== undefined && offsets[headIdx]! + rows[headIdx]!.h <= scrollTop ? first.fm : undefined;

  const curIdx = ctx.cursor === null ? -1 : rows.findIndex((r) => r.key === ctx.cursor);
  const move = (i: number): void => { const r = rows[i]; if (!r) return; ctx.act.setCursor(r.key); scrollToIndex(i, 'nearest'); };
  const find = (from: number, dir: 1 | -1, pred: (r: Row) => boolean): number => {
    for (let i = from + dir; i >= 0 && i < rows.length; i += dir) if (pred(rows[i]!)) return i;
    return -1;
  };
  const current = (): Row | undefined => rows[curIdx];
  const hunkOf = (r: Row | undefined): { fm: import('./flatten').FileModel; hunk: import('./flatten').HunkModel } | null => {
    if (r && 'hunk' in r) return { fm: r.fm, hunk: r.hunk };
    const one = r?.t === 'file' ? onlyHunk(r.fm) : undefined;
    return r?.t === 'file' && one ? { fm: r.fm, hunk: one } : null;
  };
  const isChange = (x: Row): boolean => x.t === 'hunk' || (x.t === 'file' && !!onlyHunk(x.fm));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (typing(e.target) || e.altKey || e.ctrlKey) return;
    if (e.key === 'Enter' && e.metaKey) { if (canSend) { e.preventDefault(); onSend(); } return; }
    if (e.metaKey) return;
    // Enter and Space belong to the focused button; letters and arrows work from the body or from a header button.
    const onBody = e.target === e.currentTarget;
    const r = current();
    const hk = hunkOf(r);
    const fm = r && 'fm' in r ? (r as { fm: import('./flatten').FileModel }).fm : null;
    const go = (i: number): void => { if (i >= 0) { e.preventDefault(); move(i); } };
    switch (e.key) {
      case ']': go(find(curIdx, 1, isChange)); break;
      case '[': go(find(curIdx, -1, isChange)); break;
      case '}': go(find(curIdx, 1, (x) => x.t === 'file')); break;
      case '{': go(find(curIdx, -1, (x) => x.t === 'file')); break;
      case 'ArrowDown': if (onBody) go(find(curIdx, 1, navigable)); break;
      case 'ArrowUp': if (onBody) go(find(curIdx, -1, navigable)); break;
      case 'a': if (hk && !ctx.readOnly) { e.preventDefault(); ctx.act.acceptHunk(hk.fm, hk.hunk); } break;
      case 'A': if (fm && !ctx.readOnly) { e.preventDefault(); ctx.act.acceptFile(fm); } break;
      case 'x': if (hk && !ctx.readOnly) { e.preventDefault(); ctx.act.revertHunk(hk.fm, hk.hunk); } break;
      case 'X': if (fm && !ctx.readOnly) { e.preventDefault(); ctx.act.revertFile(fm); } break;
      case 'c': {
        const line = r?.t === 'line' ? lineAnchor(r.line) : r?.t === 'split' ? (r.right && r.right.kind !== 'del' ? { side: 'new' as const, line: r.right.newNo! } : r.left?.oldNo ? { side: 'old' as const, line: r.left.oldNo } : null) : null;
        if (r && 'hunk' in r && line) { e.preventDefault(); ctx.act.comment({ path: r.fm.path, side: line.side, line: line.line, hunkHash: r.hunk.hash }); }
        break;
      }
      default:
    }
  };

  // ticket 1247: lines wider than the panel scroll sideways; a soft edge on the side that has more says so (overlay scrollbars hide until used).
  const moreRight = ctx.contentW - (scrollLeft + ctx.viewportW) > 1;
  const moreLeft = scrollLeft > 1;
  return (
    <BodyContext.Provider value={ctx}>
      <div className="relative flex min-h-0 flex-1 flex-col">
      {moreLeft ? <div aria-hidden data-testid="diff-more-left" className="pointer-events-none absolute inset-y-0 left-0 layer-sticky w-6 bg-linear-to-r from-background to-transparent" /> : null}
      {moreRight ? <div aria-hidden data-testid="diff-more-right" className="pointer-events-none absolute inset-y-0 right-0 layer-sticky w-6 bg-linear-to-l from-background to-transparent" /> : null}
      <div ref={scroller} onScroll={onScroll} onKeyDown={onKeyDown} tabIndex={0} role="region" aria-label={label} data-testid="diff-body" data-rendered={end - start} data-total={rows.length}
        style={dim ? { opacity: VIEW.dimmedOpacity } : undefined}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain bg-background focus-ring-inset">
        <span ref={probe} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 whitespace-pre type-code">{PROBE}</span>
        {pinned ? (
          <div data-testid="pinned-file" className="sticky top-0 left-0 layer-raised-top -mb-9 h-9" style={{ width: ctx.viewportW }}>
            <FileHeader fm={pinned} collapsed={false} cursor={false} pinned />
          </div>
        ) : null}
        <div style={{ position: 'relative', height: total, width: ctx.contentW }}>
          {rows.slice(start, end).map((row, k) => {
            const i = start + k;
            return (
              <div key={row.key} data-row data-row-index={i} style={{ position: 'absolute', top: offsets[i], height: row.h, left: 0, width: ctx.contentW }}>
                <RowView row={row} cursor={ctx.cursor === row.key} />
              </div>
            );
          })}
        </div>
      </div>
      </div>
    </BodyContext.Provider>
  );
}
