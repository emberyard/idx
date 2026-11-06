import { RENDERER } from '#config';
import type { ThemeName } from '@idx/tokens';
import { create } from 'zustand';

/** Appearance is System (the default), Light, or Dark. A stored Balanced choice is Dark. */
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

export function applyTheme(theme: ThemeName, root: HTMLElement = document.documentElement): void {
  root.setAttribute('data-theme-swapping', '');
  root.dataset.theme = theme;
  const later = window.requestAnimationFrame ?? ((cb: () => void) => window.setTimeout(cb, 0));
  later(() => root.removeAttribute('data-theme-swapping'));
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
    applyTheme(resolved);
    set({ preference, resolved });
  },
}));

export function initTheme(): () => void {
  const mq = window.matchMedia(QUERY);
  const sync = () => {
    const resolved = resolveTheme(useTheme.getState().preference, mq.matches);
    applyTheme(resolved);
    useTheme.setState({ resolved });
  };
  useTheme.setState({ preference: readPreference() });
  sync();
  mq.addEventListener('change', sync);
  return () => mq.removeEventListener('change', sync);
}
