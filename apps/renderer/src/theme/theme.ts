import { RENDERER } from '#config';
import { motion, type ThemeName } from '@idx/tokens';
import { create } from 'zustand';
import { preload } from '../host/preload';

/** ticket 962: System (the default), Light, or Dark. A saved "balanced" choice is Dark. */
export type ThemePreference = 'system' | 'light' | 'dark';
const QUERY = '(prefers-color-scheme: dark)';

export const resolveTheme = (pref: ThemePreference, systemDark: boolean): ThemeName =>
  pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;

function readPreference(): ThemePreference {
  const v = localStorage.getItem(RENDERER.storage.theme);
  if (v === 'balanced') {
    localStorage.setItem(RENDERER.storage.theme, 'dark');
    return 'dark';
  }
  return v === 'light' || v === 'dark' ? v : 'system';
}

type ViewTransitionDoc = Document & { startViewTransition?: (update: () => void) => unknown };

/**
 * Sets the theme. `animate` (a choice made now, or the system flipping at dusk) cross-fades the whole window in `base` 180 (ticket 1181, 1b-4):
 * the browser keeps a picture of the old look and fades it into the new one, so nothing is animated per element and no colour passes through
 * a half-way mix. Element transitions are off while it runs (`data-theme-swapping`). Reduced motion, a first paint, or a browser without
 * the API: the colours change in one frame, as before.
 */
export function applyTheme(theme: ThemeName, root: HTMLElement = document.documentElement, animate = false): void {
  const set = (): void => { root.dataset.theme = theme; };
  if (root.dataset.theme === theme) return;
  root.setAttribute('data-theme-swapping', '');
  const doc = root.ownerDocument as ViewTransitionDoc;
  const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (animate && !reduced && typeof doc.startViewTransition === 'function') doc.startViewTransition(set);
  else set();
  // Held for the cross-fade plus a frame, so no element transition (a 120 ms hover colour) ever runs against the swap.
  window.setTimeout(() => root.removeAttribute('data-theme-swapping'), animate && !reduced ? Number.parseFloat(motion.base) + RENDERER.themeSwapHoldMs : 0);
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ThemeName;
  setPreference(p: ThemePreference): void;
}

export const useTheme = create<ThemeState>((set) => ({
  preference: 'system',
  resolved: 'dark',
  setPreference(preference) {
    localStorage.setItem(RENDERER.storage.theme, preference);
    const resolved = resolveTheme(preference, window.matchMedia(QUERY).matches);
    applyTheme(resolved, document.documentElement, true);
    void tellMain(preference);
    set({ preference, resolved });
  },
}));

/** ticket 1181 (1b-13): main paints new windows in the app's own choice, not the Mac's. A missing bridge (tests, the web build) is fine. */
function tellMain(pref: ThemePreference): Promise<void> {
  try { return preload().setThemePreference(pref); } catch { return Promise.resolve(); }
}

export function initTheme(): () => void {
  const mq = window.matchMedia(QUERY);
  let first = true;
  const sync = () => {
    const resolved = resolveTheme(useTheme.getState().preference, mq.matches);
    applyTheme(resolved, document.documentElement, !first);
    first = false;
    useTheme.setState({ resolved });
  };
  useTheme.setState({ preference: readPreference() });
  void tellMain(useTheme.getState().preference);
  sync();
  mq.addEventListener('change', sync);
  return () => mq.removeEventListener('change', sync);
}
