import { type ComponentType, lazy, Suspense, type ReactNode } from 'react';
import { LazyFallback } from '../ui/LazyFallback';

/** One suspense boundary for a chunk the first window does not need. The fallback is the kit skeleton, invisible under 150 ms. */
export function LazySlot({ children, label = 'Loading', fill = false }: { children: ReactNode; label?: string; fill?: boolean }) {
  const boundary = <Suspense fallback={<LazyFallback label={label} />}>{children}</Suspense>;
  // `fill` is a flex child with a 0 basis, so the slot has the column's height before the chunk arrives.
  // A percentage height on an unsized suspense fallback collapses, and the terminal then never measures.
  if (!fill) return boundary;
  return <div data-lazy-slot="" className="flex h-full min-h-0 w-full flex-1 flex-col">{boundary}</div>;
}

/**
 * ticket 1349: a lazy page whose chunk can be fetched ahead. React shows a page that suspended no sooner than 300 ms later (its fallback
 * throttle), even when the chunk is already loaded: Settings and All chats took ~330 ms to open the first time and ~25 ms after (measured).
 * Once the module is here, the page's loader answers at once (a thenable that calls back synchronously), so React never suspends on it.
 */
export function preloadable<M>(load: () => Promise<M>) {
  let mod: M | undefined;
  let pending: Promise<M> | null = null;
  const preload = (): Promise<M> => (pending ??= load().then((m) => { mod = m; return m; }));
  /** A `lazy()` loader for one export of the module. */
  const page = <P,>(pick: (m: M) => ComponentType<P>) => (): Promise<{ default: ComponentType<P> }> => {
    if (mod !== undefined) { const ready = { default: pick(mod) }; return { then: (ok: (v: typeof ready) => unknown) => ok(ready) } as unknown as Promise<{ default: ComponentType<P> }>; }
    return preload().then((m) => ({ default: pick(m) }));
  };
  return { preload, page };
}

export const browserChunk = preloadable(() => import('../panel/BrowserView'));
/** Start the browser chunk, so the panel paints the in-flight load. */
export const preloadBrowserView = (): Promise<unknown> => browserChunk.preload();

export const terminalViewChunk = preloadable(() => import('../terminal/TerminalView'));
/**
 * Start the terminal view chunk, and the xterm chunk beside it, for surfaces that still suspend on `LazyTerminalView`
 * (a popped-out terminal, Antigravity). The chat column imports `TerminalView` directly: leaving the chat before this
 * chunk mounted skipped `terminal.open`. Tests skip xterm (the view mock is enough, and the real module is heavy).
 */
export function preloadTerminalView(): Promise<unknown> {
  const view = terminalViewChunk.preload();
  if (import.meta.env.MODE !== 'test') void import('../terminal/default-registry.js');
  return view;
}

export const diffChunk = preloadable(() => import('../panel/DiffView'));
export const terminalPanelChunk = preloadable(() => import('../panel/TerminalPanel'));
export const terminalDrawerChunk = preloadable(() => import('../panel/TerminalDrawer'));
export const LazyBrowserView = lazy(browserChunk.page((m) => m.BrowserView));
export const LazyDiffView = lazy(diffChunk.page((m) => m.DiffView));
export const LazyTerminalPanel = lazy(terminalPanelChunk.page((m) => m.TerminalPanel));
export const LazyTerminalDrawer = lazy(terminalDrawerChunk.page((m) => m.TerminalDrawer));
export const settingsChunk = preloadable(() => import('../settings/SettingsView'));
export const allChatsChunk = preloadable(() => import('../browse/AllChatsPage'));
export const LazySettingsView = lazy(settingsChunk.page((m) => m.SettingsView));
export const LazySettingsShell = lazy(settingsChunk.page((m) => m.SettingsShell));
export const LazySettingsSidebar = lazy(settingsChunk.page((m) => m.SettingsSidebar));
export const LazyAllChatsPage = lazy(allChatsChunk.page((m) => m.AllChatsPage));
export const LazyTerminalView = lazy(terminalViewChunk.page((m) => m.TerminalView));

/** The other pages and parts that load on first use. */
export const activityChunk = preloadable(() => import('../activity/ActivityPage'));
export const memoryChunk = preloadable(() => import('../memory/MemoryPage'));
export const runningChunk = preloadable(() => import('../runwatch/RunningOnMac'));
export const scheduledChunk = preloadable(() => import('../schedules/ScheduledPage'));
export const outputsChunk = preloadable(() => import('../browse/OutputsPage'));
export const tilesChunk = preloadable(() => import('../shell/TilesView'));
export const asideChunk = preloadable(() => import('../aside/AsideCard'));
export const quoteChunk = preloadable(() => import('../chat/QuoteSelection'));

/**
 * ticket 1907: everything that would load on first use, read one idle turn at a time once the app is quiet. The first open of a panel then does not wait (a page that
 * suspends shows no sooner than 300 ms later), and an update that replaces the app's files under an open window cannot break it: 28 times a panel failed with
 * "Failed to fetch dynamically imported module" in the owner's log.
 */
const REST: ReadonlyArray<() => Promise<unknown>> = [
  () => asideChunk.preload(), () => quoteChunk.preload(), () => terminalPanelChunk.preload(), () => preloadTerminalView(), () => terminalDrawerChunk.preload(), () => browserChunk.preload(), () => diffChunk.preload(),
  () => activityChunk.preload(), () => outputsChunk.preload(), () => runningChunk.preload(), () => scheduledChunk.preload(), () => memoryChunk.preload(), () => tilesChunk.preload(),
];
export function preloadRest(idle: (cb: () => void) => void): void {
  let i = 0;
  const step = (): void => { const load = REST[i]; i += 1; if (load) void load().catch(() => undefined).then(() => idle(step)); };
  idle(step);
}
