import { type EditorChoice, type EditorId, editorLabel } from '#config';
import { useEffect } from 'react';
import { create } from 'zustand';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';

interface InstalledEditors {
  /** null until the desktop shell has answered (or when it could not). */
  list: EditorId[] | null;
  loading: boolean;
  load(): void;
}

/** Installed editors, asked once per window (main detects them once per launch). */
export const useInstalledEditors = create<InstalledEditors>((set, get) => ({
  list: null,
  loading: false,
  load() {
    if (get().list !== null || get().loading) return;
    set({ loading: true });
    void Promise.resolve()
      .then(() => preload().listEditors())
      .then((list) => set({ list: [...list], loading: false }), () => set({ list: [], loading: false }));
  },
}));

/** The saved choice when it is still usable, else the first installed editor, else the macOS default app. */
export function resolveEditor(pref: EditorChoice | null, installed: readonly EditorId[] | null): EditorChoice {
  if (pref === 'default') return 'default';
  if (pref !== null && (installed === null || installed.includes(pref))) return pref;
  return installed?.[0] ?? 'default';
}

/** The editor every "Open in…" uses, its label, and an opener. */
export function useEditor(): { choice: EditorChoice; label: string; open(absPath: string): void } {
  const pref = usePrefs((p) => p.editor);
  const list = useInstalledEditors((s) => s.list);
  const load = useInstalledEditors((s) => s.load);
  useEffect(() => { load(); }, [load]);
  const choice = resolveEditor(pref, list);
  // Until the shell answers (first frame), say "editor" rather than naming one that may not be installed.
  const label = pref === null && list === null ? 'editor' : editorLabel(choice);
  return { choice, label, open: (abs) => void preload().openInEditor(abs, choice) };
}
