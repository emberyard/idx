export type CssVarReader = (name: string) => string

/** Token CSS vars per xterm theme key, first non-empty wins. Missing → xterm default. No literal colours here. */
export const TERMINAL_TOKEN_VARS = {
  background: ['--code-background', '--background'],
  foreground: ['--code-foreground', '--foreground'],
  cursor: ['--code-foreground', '--foreground'],
  selectionBackground: ['--terminal-selection'],
  // ANSI 16 from the token palette (--idx-ansi-*); the four semantic tokens stay as fallbacks.
  black: ['--idx-ansi-black'],
  red: ['--idx-ansi-red', '--error'],
  green: ['--idx-ansi-green', '--success'],
  yellow: ['--idx-ansi-yellow', '--warning'],
  blue: ['--idx-ansi-blue', '--info'],
  magenta: ['--idx-ansi-magenta'],
  cyan: ['--idx-ansi-cyan'],
  white: ['--idx-ansi-white'],
  brightBlack: ['--idx-ansi-bright-black'],
  brightRed: ['--idx-ansi-bright-red'],
  brightGreen: ['--idx-ansi-bright-green'],
  brightYellow: ['--idx-ansi-bright-yellow'],
  brightBlue: ['--idx-ansi-bright-blue'],
  brightMagenta: ['--idx-ansi-bright-magenta'],
  brightCyan: ['--idx-ansi-bright-cyan'],
  brightWhite: ['--idx-ansi-bright-white'],
} as const

export interface TerminalAppearance { theme: Record<string, string>; fontFamily?: string; fontSize?: number }

export function readTerminalAppearance(read: CssVarReader): TerminalAppearance {
  const first = (names: readonly string[]): string | undefined => {
    for (const n of names) { const v = read(n).trim(); if (v) return v }
    return undefined
  }
  const theme: Record<string, string> = {}
  for (const [key, names] of Object.entries(TERMINAL_TOKEN_VARS)) {
    const v = first(names)
    if (v !== undefined) theme[key] = v
  }
  const out: TerminalAppearance = { theme }
  const family = first(['--font-mono'])
  if (family !== undefined) out.fontFamily = family
  const size = Number.parseFloat(first(['--text-code']) ?? '')
  if (Number.isFinite(size)) out.fontSize = size
  return out
}

export function cssVarReader(el: Element = document.documentElement): CssVarReader {
  const style = getComputedStyle(el)
  return (name) => style.getPropertyValue(name)
}
