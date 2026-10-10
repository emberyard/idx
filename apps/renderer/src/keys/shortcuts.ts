import { useEffect, useRef } from 'react';
import { type MenuCommand, preload } from '../host/preload';

export type ShortcutId =
  | 'palette' | 'attention.next' | 'chat.new' | 'session.new' | 'session.close' | 'settings.open'
  | 'project.switch' | 'composer.pasteScreenshot' | 'panel.toggle' | 'sidebar.toggle';
export interface ShortcutDef { id: ShortcutId; keys: string; label: string }

export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'palette', keys: 'mod+k', label: 'Command palette' },
  { id: 'attention.next', keys: 'mod+shift+u', label: 'Next session waiting on you' },
  { id: 'chat.new', keys: 'mod+n', label: 'New chat' },
  { id: 'session.new', keys: 'mod+t', label: 'New session' },
  { id: 'session.close', keys: 'mod+w', label: 'Close session view' },
  { id: 'settings.open', keys: 'mod+,', label: 'Settings' },
  { id: 'project.switch', keys: 'mod+1…9', label: 'Switch to project 1–9' },
  { id: 'composer.pasteScreenshot', keys: 'mod+shift+v', label: 'Attach latest screenshot' },
  { id: 'panel.toggle', keys: 'mod+j', label: 'Toggle right panel' },
  { id: 'sidebar.toggle', keys: 'mod+b', label: 'Toggle sidebar' },
];

/** Native menu commands (the desktop menu may own the accelerator) mapped onto the same handlers. */
export function shortcutForMenuCommand(c: MenuCommand): { id: ShortcutId; index?: number } | null {
  const slot = /^select-project-([1-9])$/.exec(c);
  if (slot) return { id: 'project.switch', index: Number(slot[1]) - 1 };
  const map: Partial<Record<MenuCommand, ShortcutId>> = {
    'command-palette': 'palette', 'next-needs-you': 'attention.next', 'new-chat': 'chat.new', 'new-session': 'session.new',
    'close-tab': 'session.close', settings: 'settings.open', 'paste-last-screenshot': 'composer.pasteScreenshot',
    'toggle-sidebar': 'sidebar.toggle',
  };
  const id = map[c];
  return id ? { id } : null;
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey'>;

export function matchShortcut(e: KeyLike, keys: string): boolean {
  const parts = keys.split('+');
  const key = parts.at(-1) ?? '';
  const mods = new Set(parts.slice(0, -1));
  return (
    e.metaKey === mods.has('mod') && e.shiftKey === mods.has('shift') &&
    e.altKey === mods.has('alt') && e.ctrlKey === mods.has('ctrl') &&
    e.key.toLowerCase() === key.toLowerCase()
  );
}

export function matchProjectDigit(e: KeyLike): number | null {
  if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : null;
}

export function useShortcuts(handlers: Partial<Record<ShortcutId, (index?: number) => void>>): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = ref.current;
      const digit = matchProjectDigit(e);
      if (digit !== null && h['project.switch']) {
        e.preventDefault();
        h['project.switch'](digit);
        return;
      }
      for (const s of SHORTCUTS) {
        const fn = h[s.id];
        if (fn && s.id !== 'project.switch' && matchShortcut(e, s.keys)) {
          e.preventDefault();
          fn();
          return;
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    const offMenu = preload().onMenuCommand((c) => {
      const hit = shortcutForMenuCommand(c);
      if (hit) ref.current[hit.id]?.(hit.index);
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      offMenu();
    };
  }, []);
}
