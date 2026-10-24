/*
 * ticket 541: the bytes Run / Paste send to a terminal. Pure and tested (shell-payload.test.ts).
 *
 * Several lines go as ONE bracketed paste (ESC[200~ ... ESC[201~), so the shell holds them as one block and nothing runs
 * half-way; Run then adds the Return that runs the whole block. Paste adds nothing after it. The text is cleaned first: a
 * control character (ESC above all) could end the paste early and type the rest as commands, so none gets through.
 */
export const PASTE_START = '\x1b[200~'
export const PASTE_END = '\x1b[201~'

/**
 * Newlines normalised to \n, trailing blank space removed, and every control character except \n and \t dropped (ESC, DEL, C1, U+2028/9),
 * plus the invisible ones that can make a command look like another (zero-width, left-to-right / right-to-left marks and overrides,
 * isolates, the byte order mark). What the confirm shows is this text, so it is what runs.
 */
export function cleanShellText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+$/, '')
}

export const isMultiLine = (text: string): boolean => cleanShellText(text).includes('\n')

export interface PayloadOptions {
  /** Press Return after the text. */
  run: boolean
  /** The shell asked for bracketed paste (xterm `modes.bracketedPasteMode`). */
  bracketed: boolean
}

/**
 * The string to write to the PTY, or null when it cannot be sent safely: several lines into a shell without bracketed paste
 * would run line by line, so nothing is sent (the caller says so). A single line with no tab is typed as is; a tab would
 * trigger completion when typed, so such a line goes as a bracketed paste when the shell takes one, else the tab becomes spaces.
 */
export function shellPayload(text: string, { run, bracketed }: PayloadOptions): string | null {
  const t = cleanShellText(text)
  if (t === '') return null
  const multi = t.includes('\n')
  let body: string
  if (multi) {
    if (!bracketed) return null
    body = PASTE_START + t + PASTE_END
  } else if (t.includes('\t')) body = bracketed ? PASTE_START + t + PASTE_END : t.replace(/\t/g, '  ')
  else body = t
  return run ? body + '\r' : body
}
