import { BROWSER_LOAD, keysFor } from '#config';
import { size } from '@idx/tokens';
import { Plus, X } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import type { BrowserTab } from '../host/preload';
import { cn } from '../lib/cn';
import { Button, IconButton, Tooltip } from '../ui';
import { ResizeHandle } from '../ui/ResizeHandle';
import { rovingTab } from '../ui/tablist';
import { TabIcon } from './BrowserTabPicker';
import { tabDetail, tabLabel } from './browserTabs';

const T = BROWSER_LOAD.tabs;
const bar = BROWSER_LOAD.bar;
const px = (k: string): number => Number.parseFloat((size as Record<string, string>)[k] ?? '0');
/** The list's width: the token default, the least and the most a drag gives (CSS px). It also never takes more than `browser-side-tabs-share` of the panel. */
export const SIDE_TABS_WIDTH = { initial: px('browser-side-tabs'), min: px('browser-side-tabs-min'), max: px('browser-side-tabs-max') } as const;

/**
 * ticket 659: site tabs as a list down the side of the page (Chrome's vertical tabs): full titles and hosts, the one in
 * front marked, × on hover; right-click and middle click as in the strip. Same rows as the Reports list; its width comes from the side-tabs tokens and the divider.
 */
export function BrowserSideTabs({ tabs, onSelect, onClose, onMenu, onNew, tail, width, onWidth, onResizing }: {
  tabs: readonly BrowserTab[];
  onSelect(id: string): void;
  onClose(tab: BrowserTab): void;
  onMenu(e: MouseEvent<HTMLElement>, id: string): void;
  onNew(): void;
  /** ticket 1374: the shared "More tab actions" control (Close others, Close all), beside New tab. */
  tail?: ReactNode;
  /** The width a drag left (none = the default). */
  width?: number | undefined;
  /** A drag or arrow key on the divider (null = back to the default, on double-click). */
  onWidth?(width: number | null): void;
  onResizing?(dragging: boolean): void;
}) {
  const w = Math.min(SIDE_TABS_WIDTH.max, Math.max(SIDE_TABS_WIDTH.min, width ?? SIDE_TABS_WIDTH.initial));
  return (
    <div data-testid="browser-side-tabs" style={{ width: w }} className="relative flex max-w-browser-side-tabs-share shrink-0 flex-col border-r border-border">
      {onWidth ? (
        <ResizeHandle orientation="vertical" label={T.resizeSideList} direction={1} value={w} min={SIDE_TABS_WIDTH.min} max={SIDE_TABS_WIDTH.max}
          defaultValue={SIDE_TABS_WIDTH.initial} onChange={onWidth} onReset={() => onWidth(null)} {...(onResizing ? { onDragChange: onResizing } : {})}
          stretch={false} className="absolute inset-y-0 right-0 z-raised translate-x-1/2" />
      ) : null}
      <div role="tablist" aria-label={T.sideList} aria-orientation="vertical" className="min-h-0 flex-1 overflow-y-auto p-1.5"
        onKeyDown={(e) => {
          const next = rovingTab(e.nativeEvent);
          if (!next) return;
          const id = next.getAttribute('data-tab-id');
          if (id) onSelect(id);
          next.focus();
        }}>
        {tabs.map((t) => {
          const label = tabLabel(t, bar.newTab);
          const detail = tabDetail(t, null);
          return (
            <Tooltip key={t.id} bare label={t.error?.url ?? t.url}>
            <div data-side-tab={t.id} data-active={t.active ? '' : undefined} aria-description={t.error?.url ?? t.url}
              onContextMenu={(e) => { e.preventDefault(); onMenu(e, t.id); }}
              onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(t); } }}
              data-reveal-group="" className={cn('group flex min-h-control-sm items-center gap-1 rounded-md pr-0.5 text-xs', t.active ? 'bg-tab-active text-foreground shadow-[inset_2px_0_0_0_var(--idx-foreground)]' : 'text-muted-foreground state-fill hover:text-foreground')}>
              <button type="button" role="tab" id={`side-tab-${t.id}`} aria-selected={t.active} tabIndex={t.active ? 0 : -1} data-tab-id={t.id} onClick={() => onSelect(t.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 pl-1.5 text-left focus-ring-inset">
                <TabIcon tab={t} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{label}</span>
                  {detail && detail.replace(/\/$/, '') !== label ? <span className="truncate text-xs text-muted-foreground">{detail}</span> : null}
                </span>
              </button>
              <IconButton label={bar.closeTab(label)} tabIndex={-1} size="xs" variant="quiet" data-side-tab-close={t.id}
                data-reveal="" data-shown={t.active ? '' : undefined} className="shrink-0" onClick={() => onClose(t)}><X /></IconButton>
            </div>
            </Tooltip>
          );
        })}
      </div>
      <div className="flex items-center gap-1 border-t border-border p-1.5">
        <Tooltip label={bar.newTab} keys={keysFor('session.new')} className="min-w-0 flex-1">
          <Button variant="quiet" size="sm" onClick={onNew} className="w-full justify-start"><Plus aria-hidden />{bar.newTab}</Button>
        </Tooltip>
        {tail}
      </div>
    </div>
  );
}
