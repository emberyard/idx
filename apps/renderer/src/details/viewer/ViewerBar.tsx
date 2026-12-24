import { VIEWER } from '@idx/protocol/config-viewer';
import { ANNOTATE, keysFor } from '#config';
import { ChevronLeft, ChevronRight, Code, Crosshair, History, MessageSquarePlus, Minus, Plus } from 'lucide-react';
import { Button, DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../../ui';
import type { FileSet } from './fileSet';
import { MoreIcon } from '../../ui/icons';

const C = VIEWER.copy;

/**
 * ticket 1899: the one row above a file, the same for every kind: previous and next, what the file is, zoom (a picture or a page), its source,
 * its versions, point at a part, Ask, and one menu with every way out of here. A control that cannot apply to this kind is not drawn.
 */
export function ViewerBar({ set, onStep, facts, tip, zoom, source, versions, point, onAsk, askOff, more, note }: {
  set: FileSet | null; onStep?: ((delta: 1 | -1) => void) | undefined;
  /** What the file is, short, and its full path on hover. */
  facts: string; tip: string;
  zoom?: { percent: number; fitted: boolean; onStep(dir: 1 | -1): void; onToggle(): void } | undefined;
  source?: { on: boolean; label: string; onToggle(): void } | undefined;
  versions?: readonly MenuEntry[] | undefined;
  point?: { on: boolean; onToggle(): void; count?: number } | undefined;
  onAsk?: (() => void) | undefined;
  /** Why Ask cannot run here: the button stays, dimmed, and says so. */
  askOff?: string | null | undefined;
  more: readonly MenuEntry[];
  /** One quiet word beside the facts (the file was drawn again). */
  note?: string | undefined;
}) {
  const steps = set && onStep && set.files.length > 1 ? set : null;
  const n = steps?.files.length ?? 0;
  const place = steps ? (steps.scope === 'answer' ? C.inAnswer : C.inChat)(steps.at + 1, n) : '';
  return (
    <div role="toolbar" aria-label={C.toolbar} data-testid="file-toolbar" className="flex h-group-header shrink-0 items-center gap-0.5 border-b border-separator px-2">
      {steps ? (
        <div className="flex shrink-0 items-center pr-1">
          <Tooltip label={C.prev} keys="left"><IconButton label={C.prev} size="sm" variant="quiet" data-testid="file-prev" onClick={() => onStep!(-1)}><ChevronLeft /></IconButton></Tooltip>
          <Tooltip label={place}><span data-testid="file-place" className="min-w-8 text-center type-meta text-muted-foreground tabular-nums">{steps.at + 1}/{n}</span></Tooltip>
          <Tooltip label={C.next} keys="right"><IconButton label={C.next} size="sm" variant="quiet" data-testid="file-next" onClick={() => onStep!(1)}><ChevronRight /></IconButton></Tooltip>
        </div>
      ) : null}
      <Tooltip bare label={tip}><span data-testid="file-facts" className="min-w-0 flex-1 truncate px-1 type-meta text-muted-foreground tabular-nums">{note ? <span className="text-foreground">{note} · </span> : null}{facts}</span></Tooltip>
      {zoom ? (
        <div className="flex shrink-0 items-center">
          <Tooltip label={C.zoomOut} keys="-"><IconButton label={C.zoomOut} size="sm" variant="quiet" onClick={() => zoom.onStep(-1)}><Minus /></IconButton></Tooltip>
          <Tooltip label={zoom.fitted ? C.toActual : C.toFit} keys={zoom.fitted ? '1' : '0'}>
            <Button size="sm" variant="quiet" look="text" data-testid="zoom-level" aria-label={`${Math.round(zoom.percent)}%. ${zoom.fitted ? C.toActual : C.toFit}`} className="min-w-12 px-1 tabular-nums" onClick={zoom.onToggle}>{Math.round(zoom.percent)}%</Button>
          </Tooltip>
          <Tooltip label={C.zoomIn} keys="="><IconButton label={C.zoomIn} size="sm" variant="quiet" onClick={() => zoom.onStep(1)}><Plus /></IconButton></Tooltip>
        </div>
      ) : null}
      {source ? <Tooltip label={source.label}><IconButton label={source.label} size="sm" variant="quiet" aria-pressed={source.on} data-testid="file-source" onClick={source.onToggle}><Code /></IconButton></Tooltip> : null}
      {versions && versions.length > 0 ? (
        <DropdownMenu label={C.versions} align="end" entries={[...versions]}
          trigger={(p) => <Tooltip label={C.versions}><IconButton {...p} label={C.versions} size="sm" variant="quiet" data-testid="file-versions"><History /></IconButton></Tooltip>} />
      ) : null}
      {point ? (
        <Tooltip label={point.on ? C.pointOff : C.pointHelp} keys={keysFor('browser.annotate')}>
          <IconButton label={point.on ? C.pointOff : C.point} size="sm" variant={point.on ? 'secondary' : 'quiet'} aria-pressed={point.on} data-testid="file-point" className="relative" onClick={point.onToggle}>
            <Crosshair />
            {point.count ? <span aria-label={ANNOTATE.copy.countBadge(point.count)} className="absolute -right-0.5 -top-0.5 rounded-full bg-hover px-1 type-caption text-foreground">{point.count}</span> : null}
          </IconButton>
        </Tooltip>
      ) : null}
      {/* The press keeps a text selection: Ask then asks about that part. */}
      {onAsk ? <Tooltip label={askOff ?? C.askHelp}><Button size="sm" variant="secondary" data-testid="file-ask" aria-disabled={askOff ? true : undefined} className="ml-1 shrink-0 aria-disabled:opacity-50" onMouseDown={(e) => e.preventDefault()} onClick={askOff ? undefined : onAsk}><MessageSquarePlus aria-hidden />{C.ask}</Button></Tooltip> : null}
      <DropdownMenu label={C.more} align="end" entries={[...more]}
        trigger={(p) => <Tooltip label={C.more}><IconButton {...p} label={C.more} size="sm" variant="quiet" data-testid="file-open-in"><MoreIcon /></IconButton></Tooltip>} />
    </div>
  );
}
