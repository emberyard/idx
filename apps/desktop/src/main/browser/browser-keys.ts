import { SHORTCUTS, type ShortcutId } from '@idx/protocol/config';

/** What main sees of a key press in a page (Electron `Input`). */
export interface KeyInput { type: string; key: string; code?: string; meta: boolean; shift: boolean; alt: boolean; control: boolean }

/** Browser keys main handles while the page has focus, plus the IDX-7 pop-out / dock-back keys and IDX-53 ⌘W. */
export type BrowserKeyAction =
  | 'find' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'reload' | 'hardReload' | 'devtools' | 'device' | 'address' | 'back' | 'forward'
  | 'popOut' | 'dockBack' | 'close' | 'newTab' | 'allTabs' | 'maximize' | 'annotate';

const ACTIONS: ReadonlyArray<[ShortcutId, BrowserKeyAction]> = [
  ['browser.find', 'find'], ['browser.zoomIn', 'zoomIn'], ['browser.zoomOut', 'zoomOut'], ['browser.zoomReset', 'zoomReset'],
  ['browser.hardReload', 'hardReload'], ['browser.reload', 'reload'], ['browser.devtools', 'devtools'], ['browser.device', 'device'],
  ['browser.address', 'address'], ['browser.back', 'back'], ['browser.forward', 'forward'], ['browser.allTabs', 'allTabs'], ['browser.annotate', 'annotate'],
  ['view.popOut', 'popOut'], ['view.dockBack', 'dockBack'],
  // IDX-53: ⌘W in the page closes that tab (main tells the panel; a popped-out tab's window closes).
  ['close.focused', 'close'],
  // IDX-461: ⌘T in the page opens a new Browser tab (main does it; the page never sees the key).
  ['session.new', 'newTab'],
  // IDX-659: ⌘⇧J in the page switches the panel between beside the chat and full width (the panel's own key).
  ['panel.maximize', 'maximize'],
];

const KEY_NAME: Record<string, string[]> = { plus: ['+', '='], '-': ['-', '_'], '=': ['=', '+'] };
const CODE_FOR: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '0': 'Digit0', '-': 'Minus', '=': 'Equal', plus: 'Equal' };

export function matchKey(input: KeyInput, combo: string): boolean {
  const parts = combo.split('+');
  const key = parts.at(-1) ?? '';
  const mods = new Set(parts.slice(0, -1));
  // ⌘+ on a US layout is ⌘⇧= ; the table's `plus` tolerates Shift.
  const shiftOk = key === 'plus' ? true : input.shift === mods.has('shift');
  if (input.meta !== mods.has('mod') || input.alt !== mods.has('alt') || input.control !== mods.has('ctrl') || !shiftOk) return false;
  const k = input.key.toLowerCase();
  const names = KEY_NAME[key] ?? [key.toLowerCase()];
  if (names.includes(k)) return true;
  if (input.code && CODE_FOR[key] === input.code) return true;
  // ⌥ turns a letter into another character on macOS (⌥⌘I reports "ˆ"): match the physical key.
  return /^[a-z]$/.test(key) && input.code === `Key${key.toUpperCase()}`;
}

/** The browser action a key-down in the page means, or null (the page gets the key). */
export function browserKeyAction(input: KeyInput): BrowserKeyAction | null {
  if (input.type !== 'keyDown') return null;
  for (const [id, action] of ACTIONS) {
    const s = SHORTCUTS.find((x) => x.id === id);
    if (s?.keys.some((c) => matchKey(input, c))) return action;
  }
  return null;
}
