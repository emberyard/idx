import { LAYOUT, RENDERER } from '#config';
import { type ReactNode, useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { DEFAULT_SIZES } from './layout';

/**
 * ticket 1181 (1b-12): what the window draws until the app has loaded. It is the shape of the real app (a 44 px header band with its hairline, the sidebar at the
 * width and visibility it had last time, three nav-row stubs), so when the app arrives nothing moves: the main area used to jump 51 px at the swap
 * (the placeholder sidebar was 248 wide, the real one 300). Stubs are still (no pulse): a load under half a second should not flicker.
 */
export interface BootLayout { sidebarOpen: boolean; sidebar: number }

/** The sidebar as the last session left it (written by AppShell). Missing or unreadable: the default, open. */
export function readBootLayout(): BootLayout {
  try {
    const v = JSON.parse(localStorage.getItem(RENDERER.storage.bootLayout) ?? 'null') as Partial<BootLayout> | null;
    if (v && typeof v.sidebar === 'number' && v.sidebar > 0 && typeof v.sidebarOpen === 'boolean') return { sidebarOpen: v.sidebarOpen, sidebar: v.sidebar };
  } catch { /* storage blocked or not JSON */ }
  return { sidebarOpen: true, sidebar: DEFAULT_SIZES.sidebar };
}
export function writeBootLayout(l: BootLayout): void {
  try {
    const cur = localStorage.getItem(RENDERER.storage.bootLayout);
    const next = JSON.stringify(l);
    if (cur !== next) localStorage.setItem(RENDERER.storage.bootLayout, next);
  } catch { /* storage blocked: the next launch uses the default */ }
}

export function BootSkeleton({ label, drag = false, children, className }: { label?: string; drag?: boolean; children?: ReactNode; className?: string }) {
  const [layout] = useState(readBootLayout);
  const docked = layout.sidebarOpen && window.innerWidth >= LAYOUT.sidebar.narrowBelow;
  return (
    <div role={label ? 'status' : undefined} aria-label={label} data-boot-skeleton className={cn('flex h-full bg-background', className)}>
      {docked ? (
        <div data-testid="boot-sidebar" className="flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar" style={{ width: layout.sidebar }}>
          <div className={cn('h-sheet-header shrink-0', drag && 'app-drag')} />
          <div aria-hidden className="flex flex-col gap-2 p-2">
            {[0, 1, 2].map((i) => <div key={i} className="h-control-sm rounded-md bg-overlay-hover" />)}
          </div>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn('h-sheet-header shrink-0 border-b border-border', drag && 'app-drag')} />
        <div className="flex flex-1 items-center justify-center">{children}</div>
      </div>
    </div>
  );
}

/**
 * The skeleton stays over the app for one `exit` fade (120) after the app has mounted, so the swap is a cross-fade, not a cut.
 * Taken out of the page when the fade ends; it never takes a click.
 */
export function BootVeil() {
  const [gone, setGone] = useState(false);
  // ticket 1259: never trust the animation alone. If the fade cannot run (an undefined var() makes the whole `animation` invalid, so
  // `animationend` never fires), the veil still leaves; otherwise the app sits under a skeleton forever while it takes clicks.
  useEffect(() => {
    const t = window.setTimeout(() => setGone(true), RENDERER.bootVeilMaxMs);
    return () => window.clearTimeout(t);
  }, []);
  if (gone) return null;
  return (
    <div aria-hidden data-boot-veil className="pointer-events-none fixed inset-0 layer-veil animate-toast-out" onAnimationEnd={() => setGone(true)}>
      <BootSkeleton />
    </div>
  );
}
