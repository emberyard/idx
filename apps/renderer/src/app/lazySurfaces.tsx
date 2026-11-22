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

let browserView: Promise<{ default: typeof import('../panel/BrowserView').BrowserView }> | null = null;
function loadBrowserView() {
  browserView ??= import('../panel/BrowserView').then((m) => ({ default: m.BrowserView }));
  return browserView;
}
/** Start the browser chunk. Same promise `LazyBrowserView` suspends on, so the panel paints the in-flight load. */
export function preloadBrowserView(): Promise<unknown> {
  return loadBrowserView();
}

let terminalView: Promise<{ default: typeof import('../terminal/TerminalView').TerminalView }> | null = null;
function loadTerminalView() {
  terminalView ??= import('../terminal/TerminalView').then((m) => ({ default: m.TerminalView }));
  return terminalView;
}
/**
 * Start the terminal view chunk, and the xterm chunk beside it, for surfaces that still suspend on `LazyTerminalView`
 * (a popped-out terminal, Antigravity). The chat column imports `TerminalView` directly: leaving the chat before this
 * chunk mounted skipped `terminal.open`. Tests skip xterm (the view mock is enough, and the real module is heavy).
 */
export function preloadTerminalView(): Promise<unknown> {
  const view = loadTerminalView();
  if (import.meta.env.MODE !== 'test') void import('../terminal/default-registry.js');
  return view;
}

export const LazyBrowserView = lazy(loadBrowserView);
export const LazyDiffView = lazy(() => import('../panel/DiffView').then((m) => ({ default: m.DiffView })));
export const LazyTerminalPanel = lazy(() => import('../panel/TerminalPanel').then((m) => ({ default: m.TerminalPanel })));
export const LazyTerminalDrawer = lazy(() => import('../panel/TerminalDrawer').then((m) => ({ default: m.TerminalDrawer })));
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

export const settingsChunk = preloadable(() => import('../settings/SettingsView'));
export const allChatsChunk = preloadable(() => import('../browse/AllChatsPage'));
export const LazySettingsView = lazy(settingsChunk.page((m) => m.SettingsView));
export const LazySettingsShell = lazy(settingsChunk.page((m) => m.SettingsShell));
export const LazyAllChatsPage = lazy(allChatsChunk.page((m) => m.AllChatsPage));
export const LazyTerminalView = lazy(loadTerminalView);
