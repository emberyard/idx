import { CURSOR_CLI } from '@idx/protocol/config'

const VERSION = new RegExp(CURSOR_CLI.versionPattern, 'm')
const NOT_CURSOR = new RegExp(CURSOR_CLI.notCursorPattern, 'i')
const NOT_SIGNED_IN = new RegExp(CURSOR_CLI.notSignedInPattern, 'i')
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g

export const stripAnsi = (s: string): string => s.replace(ANSI, '')

/** `cursor-agent --version` -> the build id ("2026.01.23-916f423"), or undefined when the output is not Cursor's. */
export function parseCursorVersion(stdout: string): string | undefined {
  const text = stripAnsi(stdout)
  if (NOT_CURSOR.test(text.trim())) return undefined
  return VERSION.exec(text)?.[1]
}

/** True when `--version` output says the binary is Grok Build's `agent`, not Cursor's. */
export const isGrokVersion = (stdout: string): boolean => NOT_CURSOR.test(stripAnsi(stdout).trim())

/**
 * `cursor-agent status` text -> signed in? Live output of 2026.01.23 when signed out is "Not logged in" (after a spinner
 * line). The signed-in text is NOT verified, so anything else on a clean exit counts as signed in; `undefined` = no answer.
 */
export function parseCursorStatus(stdout: string, code: number | null): boolean | undefined {
  const text = stripAnsi(stdout)
  if (NOT_SIGNED_IN.test(text)) return false
  if (code === 0 && text.trim() !== '') return true
  return undefined
}
