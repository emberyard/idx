import { type EditorChoice, type EditorId, editorLabel, OPEN_IN, type OpenInTarget } from '#config';
import { useEffect } from 'react';
import { create } from 'zustand';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';
import { Code, ExternalLink, FolderOpen } from 'lucide-react';
import type { MenuEntry } from '../ui/DropdownMenu';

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

/**
 * The saved choice when it is still usable; else config's default editor (D4: Cursor) when installed, else the first
 * installed editor in the "Open in" order, else any installed one, else the macOS default app.
 */
export function resolveEditor(pref: EditorChoice | null, installed: readonly EditorId[] | null): EditorChoice {
  if (pref === 'default') return 'default';
  if (pref !== null && (installed === null || installed.includes(pref))) return pref;
  if (installed === null) return 'default'; // not known yet: never name an editor that may be missing
  const ordered: EditorId[] = OPEN_IN.menuOrder.flatMap((t) => (t !== 'finder' && installed.includes(t) ? [t] : []));
  return installed.includes(OPEN_IN.defaultEditor) ? OPEN_IN.defaultEditor : ordered[0] ?? installed[0] ?? 'default';
}

/**
 * Decision D4: the "Open in" targets for a menu, in config order: installed editors only, plus Finder (always there).
 * Unknown until the shell answers (`installed` null): Finder alone, so a menu never names an editor that may be missing.
 */
export function openInTargets(installed: readonly EditorId[] | null): OpenInTarget[] {
  return OPEN_IN.menuOrder.filter((t) => t === 'finder' || (installed !== null && installed.includes(t)));
}
export const openInLabel = (t: OpenInTarget): string => (t === 'finder' ? OPEN_IN.finderLabel : editorLabel(t));

/**
 * The "Open in" entry of a file or folder menu (D4; ticket 204): ONE row that opens its targets in place, so the menu stays
 * short however many editors are installed. The target for the plain "Open" says Default.
 */
export function useOpenInEntries(): (absPath: string) => MenuEntry[] {
  const editor = useEditor();
  const list = useInstalledEditors((s) => s.list);
  return (absPath) => [
    {
      kind: 'item', id: 'open-in', label: OPEN_IN.groupLabel, icon: ExternalLink, onSelect: () => undefined,
      submenu: openInTargets(list).map((t): MenuEntry => ({
        kind: 'item', id: `open-in-${t}`, label: openInLabel(t), icon: t === 'finder' ? FolderOpen : Code,
        ...(t === editor.choice ? { description: 'Default' } : {}),
        onSelect: () => (t === 'finder' ? void preload().revealInFinder(absPath) : void preload().openInEditor(absPath, t)),
      })),
    },
  ];
}

/** The editor every plain "Open" / "Open in <editor>" uses (D4 default: Cursor), its label, and an opener. */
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
