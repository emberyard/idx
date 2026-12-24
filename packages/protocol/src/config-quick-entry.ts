/**
 * ticket 1908: Quick entry. One key from any app opens a small panel over what is in front; Enter starts an ordinary new chat in the background.
 * Its anchor is Claude Desktop's Quick Entry (support.claude.com article 12626668, read 24 Dec 2026).
 */
export const QUICK_ENTRY = {
  /** The panel's own window id (never saved, never in the window list). */
  windowId: 'quick-entry',
  /** The page beside index.html in the built renderer. */
  page: 'quick.html',
  /** The host setting: keys as every other shortcut is written; null = no key. */
  settingKey: 'quickEntryKey',
  defaultKeys: 'ctrl+alt+space',
  /** The panel, in CSS px. `gutter` is the clear edge around it that holds its shadow; `height` leaves room for an open list. */
  panel: { width: 640, gutter: 32, height: 560, topShare: 0.2 },
  maxLines: 8,
  /** The window is made this long after the app is up, so the first press is as quick as the rest. */
  warmAfterMs: 6000,
  /** "Started in …" stays this long. */
  startedMs: 1800,
  /** The keyboard may leave the panel this long before it counts as a click elsewhere. */
  blurGraceMs: 120,
  /** While another copy of the app holds the key, look again this often. */
  retryMs: 60_000,
  /** Which key this running app holds, for the other installed flavours to read. */
  claimFile: 'quick-entry-key.json',
  storage: { retry: 'idx.quickEntry.retry', place: 'idx.quickEntry.place' },
  copy: {
    name: 'Quick entry',
    command: 'Quick entry',
    label: 'Start a chat',
    placeholder: 'What should be done?',
    send: 'Start',
    sending: 'Starting…',
    project: 'Project',
    startedIn: (project: string): string => `Started in ${project}`,
    startedNoProject: 'Started',
    open: 'Open',
    notStarted: 'Not started.',
    notSent: 'The chat is there, but your words did not reach it. Press Enter to send them again.',
    kept: 'Your words are still here.',
    offline: 'Still connecting. Your words stay here.',
    terminalOnly: (agent: string): string => `${agent} opens in a terminal only. Pick another agent to start from here.`,
    failedTitle: 'A chat was not started',
    failedBody: 'Your words are kept in Quick entry.',
    work: 'What is going on',
    row: (group: string, count: number | null, title: string): string => `${group}${count === null ? '' : `, ${count}`}: open ${title}`,
    settings: {
      label: 'Quick entry',
      help: 'Opens a small box over any app. Enter starts a chat in the background.',
      more: 'macOS does not say when another app uses the same key. If both open, pick another key here.',
      set: 'Change key',
      press: 'Press the new key…',
      clear: 'Clear',
      none: 'No key',
      taken: (app: string): string => `${app} already uses this key. It works here once ${app} is closed, or pick another.`,
      refused: 'macOS did not give this key. Pick another.',
      needsModifier: 'Add ⌃, ⌥ or ⌘ to the key.',
    },
  },
} as const;

/** Is the key working? `off`: none set. `taken`: another running copy of the app holds it. `refused`: macOS or the key itself said no. */
export type QuickKeyState = { keys: string | null; state: 'on' | 'off' | 'taken' | 'refused'; by?: string };

const NAMED: Readonly<Record<string, string>> = {
  Space: 'space', Enter: 'enter', Tab: 'tab', Backspace: 'backspace', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
};
const ACCELERATOR: Readonly<Record<string, string>> = {
  mod: 'Command', ctrl: 'Control', alt: 'Alt', shift: 'Shift', space: 'Space', enter: 'Return', tab: 'Tab', backspace: 'Backspace', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
};
const isKey = (k: string): boolean => /^([a-z0-9]|f([1-9]|1\d|2[0-4]))$/.test(k) || Object.values(NAMED).includes(k);

/** The pressed key as the app writes keys ("ctrl+alt+space"); null while only modifiers are down or the key has no name here. */
export function quickKeysOf(e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string | null {
  const key = NAMED[e.code] ?? /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase() ?? /^Digit(\d)$/.exec(e.code)?.[1] ?? (/^F\d{1,2}$/.test(e.code) ? e.code.toLowerCase() : undefined);
  if (key === undefined) return null;
  return [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'mod', key].filter(Boolean).join('+');
}

/** A bare letter would be swallowed in every app: a key needs ⌃, ⌥ or ⌘, or to be a function key. */
export function quickKeysAllowed(keys: string): boolean {
  const parts = keys.split('+');
  const key = parts.at(-1) ?? '';
  const mods = parts.slice(0, -1);
  if (!isKey(key) || new Set(mods).size !== mods.length || mods.some((m) => !['ctrl', 'alt', 'shift', 'mod'].includes(m))) return false;
  return /^f\d/.test(key) || mods.some((m) => m !== 'shift');
}

/** The same key in Electron's words; null for one that is not allowed. */
export function quickAccelerator(keys: string): string | null {
  if (!quickKeysAllowed(keys)) return null;
  return keys.split('+').map((k) => ACCELERATOR[k] ?? k.toUpperCase()).join('+');
}
