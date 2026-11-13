import { lazy, Suspense, type ReactNode } from 'react';
import { LazyFallback } from '../ui/LazyFallback';

/** One suspense boundary for a chunk the first window does not need. The fallback is the kit skeleton, invisible under 150 ms. */
export function LazySlot({ children, label = 'Loading' }: { children: ReactNode; label?: string }) {
  return <Suspense fallback={<LazyFallback label={label} />}>{children}</Suspense>;
}

export const LazyBrowserView = lazy(() => import('../panel/BrowserView').then((m) => ({ default: m.BrowserView })));
export const LazyDiffView = lazy(() => import('../panel/DiffView').then((m) => ({ default: m.DiffView })));
export const LazyTerminalPanel = lazy(() => import('../panel/TerminalPanel').then((m) => ({ default: m.TerminalPanel })));
export const LazyTerminalDrawer = lazy(() => import('../panel/TerminalDrawer').then((m) => ({ default: m.TerminalDrawer })));
export const LazySettingsView = lazy(() => import('../settings/SettingsView').then((m) => ({ default: m.SettingsView })));
export const LazySettingsShell = lazy(() => import('../settings/SettingsView').then((m) => ({ default: m.SettingsShell })));
export const LazyTerminalView = lazy(() => import('../terminal/TerminalView').then((m) => ({ default: m.TerminalView })));
