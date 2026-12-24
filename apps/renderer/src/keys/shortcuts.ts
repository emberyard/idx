import { useEffect, useRef } from 'react';
import { SHORTCUTS, type ShortcutId } from '#config';
import { recordKeyUse, recordMenuUse } from './hints';
import { type MenuCommand, preload } from '../host/preload';

export { SHORTCUTS };
export type { ShortcutId };

/** Native menu commands (the desktop menu owns the accelerator) mapped onto the same handlers, from the shared table. */
export function shortcutForMenuCommand(c: MenuCommand): { id: ShortcutId; index?: number } | null {
  const project = /^select-project-([1-9])$/.exec(c);
  if (project) return { id: 'project.switch', index: Number(project[1]) - 1 };
  const session = /^select-session-([1-9])$/.exec(c);
  if (session) return { id: 'session.switch', index: Number(session[1]) - 1 };
  const hit = SHORTCUTS.find((s) => 'command' in s && s.command === c);
  return hit ? { id: hit.id } : null;
}

/** Keys the window-level handler dispatches: app-scope chords. Bare keys (Esc, 1/2/3, ↵) belong to their surface. */
const isChord = (keys: string): boolean => /(^|\+)(mod|ctrl)\+/.test(keys);

/** ticket 802: some chords of a shortcut (boxEmptyKeys) jump prompts only while the message box is empty. */
function promptJumpBlocked(s: { id: string; boxEmptyKeys?: readonly string[] }, matched: string): boolean {
  if (!s.boxEmptyKeys?.includes(matched)) return false;
  const active = document.activeElement;
  const focused = active instanceof HTMLTextAreaElement && active.getAttribute('aria-label') === 'Message' ? active : null;
  const box = focused ?? document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
  return box !== null && box.value.length > 0;
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey'> & { code?: string };

/** Keys whose `key` changes under Shift (⌘⇧[ reports `{` on US layouts); matched by physical `code` too. */
const CODE_FOR: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', space: 'Space' };
/** Table key names whose DOM `key` differs. */
const DOM_KEY: Record<string, string> = { up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', esc: 'escape', space: ' ' };

/** The app-scope shortcut a key event means (⌘1–9 and ⌥⌘1–9 included), or null. Used where no handlers are mounted yet. */
export function shortcutForKey(e: KeyLike, platform = 'darwin'): { id: ShortcutId; index?: number } | null {
  const session = matchSessionDigit(e, platform);
  if (session !== null) return { id: 'session.switch', index: session };
  const digit = matchProjectDigit(e, platform);
  if (digit !== null) return { id: 'project.switch', index: digit };
  const hit = SHORTCUTS.find((s) => s.scope === 'app' && s.id !== 'project.switch' && s.id !== 'session.switch' && s.keys.some((k) => isChord(k) && matchShortcut(e, k, platform)));
  return hit ? { id: hit.id } : null;
}

function keyMatches(e: KeyLike, key: string, mods: Set<string>): boolean {
  return e.key.toLowerCase() === (DOM_KEY[key] ?? key.toLowerCase()) || (CODE_FOR[key] !== undefined && e.code === CODE_FOR[key])
    // ⌥ turns a letter into another character on macOS (⌥⌘N reports "˜"): match the physical key instead.
    || (mods.has('alt') && /^[a-z]$/.test(key) && e.code === `Key${key.toUpperCase()}`)
    // ⇧. reports ">" and ⌥. reports "≥" (⇧⌘. Back to chat, ⌥⌘. Show terminal).
    || (key === '.' && (mods.has('shift') || mods.has('alt')) && e.code === 'Period')
    // ⌥1 is not the character "1" (it is "¡" on a US layout). Digit1 is the physical key.
    || (mods.has('alt') && /^[1-9]$/.test(key) && e.code === `Digit${key}`);
}

/**
 * `mod` is the Command key on macOS and the Control key on Linux and Windows.
 * The default platform is macOS so existing tests (and any caller that omits it) keep Command.
 */
export function matchShortcut(e: KeyLike, keys: string, platform = 'darwin'): boolean {
  const parts = keys.split('+');
  const key = parts.at(-1) ?? '';
  const mods = new Set(parts.slice(0, -1));
  if (!keyMatches(e, key, mods)) return false;
  if (e.shiftKey !== mods.has('shift') || e.altKey !== mods.has('alt')) return false;
  if (platform === 'darwin') return e.metaKey === mods.has('mod') && e.ctrlKey === mods.has('ctrl');
  // On Linux and Windows, `mod` and `ctrl` are the same physical key.
  const wantCtrl = mods.has('mod') || mods.has('ctrl');
  return e.ctrlKey === wantCtrl && e.metaKey === false;
}

export function matchProjectDigit(e: KeyLike, platform = 'darwin'): number | null {
  const primary = platform === 'darwin' ? e.metaKey : e.ctrlKey;
  const other = platform === 'darwin' ? e.ctrlKey : e.metaKey;
  if (!primary || e.shiftKey || e.altKey || other) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : null;
}

/** ⌥⌘1–9 (Ctrl+Alt+1–9 where mod is Ctrl). Option remaps the character, so DigitN counts too. */
export function matchSessionDigit(e: KeyLike, platform = 'darwin'): number | null {
  const primary = platform === 'darwin' ? e.metaKey : e.ctrlKey;
  const other = platform === 'darwin' ? e.ctrlKey : e.metaKey;
  if (!primary || !e.altKey || e.shiftKey || other) return null;
  if (/^[1-9]$/.test(e.key)) return Number(e.key) - 1;
  const code = /^Digit([1-9])$/.exec(e.code ?? '');
  return code ? Number(code[1]) - 1 : null;
}

/** True when `e` is one of the combos stored for `id`. */
export function hitShortcut(e: KeyLike, id: ShortcutId, platform = 'darwin'): boolean {
  const s = SHORTCUTS.find((x) => x.id === id);
  return s?.keys.some((k) => matchShortcut(e, k, platform)) ?? false;
}

type Handlers = Partial<Record<ShortcutId, (index?: number) => void>>;
const NO_HANDLERS: Handlers = {};
/** Mounted `useShortcuts` handler sets, newest last, so ⌘K can run a key's handler without a key press. */
const mounted: { current: Handlers }[] = [];

/**
 * Runs the handler bound to `id` by the most recently mounted `useShortcuts` (e.g. the composer's
 * ⌘⇧V, whose attachments live in the composer). Returns false when nothing handles it.
 */
export function runShortcut(id: ShortcutId, index?: number): boolean {
  for (let i = mounted.length - 1; i >= 0; i--) {
    const fn = mounted[i]?.current[id];
    if (fn) { fn(index); return true; }
  }
  return false;
}

/**
 * `enabled: false` (ticket 217: a chat column that is not the focused one) keeps the hook mounted but inert, so a key bound
 * by every column's view (Fork, Archive, Find…) runs once, in the focused column, not once per column.
 */
export function useShortcuts(handlers: Handlers, enabled = true): void {
  const ref = useRef<Handlers>(handlers);
  ref.current = enabled ? handlers : NO_HANDLERS;
  useEffect(() => {
    mounted.push(ref);
    const platform = (() => { try { return preload().platform ?? 'darwin'; } catch { return 'darwin'; } })();
    const onKey = (e: KeyboardEvent) => {
      const h = ref.current;
      const sessionDigit = matchSessionDigit(e, platform);
      if (sessionDigit !== null && h['session.switch']) {
        e.preventDefault();
        recordKeyUse('session.switch');
        h['session.switch'](sessionDigit);
        return;
      }
      const digit = matchProjectDigit(e, platform);
      if (digit !== null && h['project.switch']) {
        e.preventDefault();
        recordKeyUse('project.switch');
        h['project.switch'](digit);
        return;
      }
      for (const s of SHORTCUTS) {
        const fn = h[s.id];
        if (!fn || s.scope !== 'app' || s.id === 'project.switch' || s.id === 'session.switch') continue;
        const hit = s.keys.find((k) => isChord(k) && matchShortcut(e, k, platform));
        if (hit && !promptJumpBlocked(s, hit)) {
          e.preventDefault();
          recordKeyUse(s.id);
          fn();
          return;
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    const offMenu = preload().onMenuCommand((c) => {
      const hit = shortcutForMenuCommand(c);
      if (hit) {
        recordMenuUse(hit.id, SHORTCUTS.find((s) => s.id === hit.id)?.keys[0]);
        ref.current[hit.id]?.(hit.index);
      }
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      offMenu();
      const at = mounted.indexOf(ref);
      if (at >= 0) mounted.splice(at, 1);
    };
  }, []);
}
