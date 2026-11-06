import { Copy, MousePointer2, Rows3, Save, TextSelect } from 'lucide-react'
import { keysFor, showHereLabel, TERMINAL_COPY } from '@idx/protocol/config'
import { uiPlatform } from '../lib/format'
import { toast } from '../ui/Toast'
import { preload, type SaveTextResult } from '../host/preload'
import type { MenuEntry } from '../ui'
import { findSecrets, sizeSummary, type CopyScope } from './copy-text.js'
import type { TerminalCopyResult } from './terminal-registry.js'

const C = TERMINAL_COPY.copy

/** The part of the registry a copy needs (a test double implements just this). */
export interface CopySource {
  front(): string | null
  hasSelection(id: string): boolean
  selectAll(id: string): boolean
  readText(id: string, scope: CopyScope): Promise<TerminalCopyResult | null>
}

/** "whole scrollback", "last 500 lines"… as the toast says it. */
export function scopeName(scope: CopyScope): string {
  switch (scope.kind) {
    case 'scrollback': return 'whole scrollback'
    case 'screen': return 'visible screen'
    case 'selection': return 'selection'
    case 'lastLines': return `last ${scope.count.toLocaleString('en-US')} lines`
  }
}

/** The toast for a finished copy or save: counts, then (only when true) the cap, size and secrets lines. */
export function copyToastLines(r: TerminalCopyResult, scope: CopyScope): { description: string; tone: 'success' | 'warning' } {
  const lines = [sizeSummary(r)]
  if (r.capped && scope.kind !== 'screen' && scope.kind !== 'selection') lines.push(C.capped(r.scrollbackLimit))
  const large = r.chars > TERMINAL_COPY.warnChars
  if (large) lines.push(C.large)
  const secrets = findSecrets(r.text).length > 0
  if (secrets) lines.push(TERMINAL_COPY.secretNotice)
  return { description: lines.join('\n'), tone: large || secrets ? 'warning' : 'success' }
}

/**
 * Copies a terminal's text to the clipboard as plain text and says what was copied. The text is never changed; the
 * secrets notice only warns. Returns the result (null when nothing was copied).
 */
export async function copyTerminalOutput(src: CopySource, id: string | null, scope: CopyScope): Promise<TerminalCopyResult | null> {
  const target = id ?? src.front?.() ?? null
  if (target === null) { toast({ title: C.unavailable, tone: 'neutral' }); return null }
  let r: TerminalCopyResult | null
  try { r = await src.readText(target, scope) } catch (e) {
    toast({ title: "Couldn't read the terminal", description: e instanceof Error ? e.message : String(e), tone: 'error' })
    return null
  }
  if (r === null) { toast({ title: C.unavailable, tone: 'neutral' }); return null }
  if (r.text === '') { toast({ title: scope.kind === 'selection' ? C.scopes.selection.none : C.nothing, tone: 'neutral' }); return null }
  try {
    await navigator.clipboard.writeText(r.text)
  } catch (e) {
    toast({ title: "Couldn't copy the terminal output", description: e instanceof Error ? e.message : String(e), tone: 'error' })
    return null
  }
  const t = copyToastLines(r, scope)
  toast({ title: `Copied ${scopeName(scope)}`, description: t.description, tone: t.tone })
  return r
}

const pad = (n: number): string => String(n).padStart(2, '0')
/** terminal-output-20261015-094512.txt */
export function saveFileName(now: Date = new Date()): string {
  const d = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${TERMINAL_COPY.save.namePrefix}-${d}.${TERMINAL_COPY.save.extension}`
}

/**
 * "Save as file…": the whole scrollback as plain text in a file the user places (native dialog, Desktop first), for outputs
 * too big to paste. Same text, counts and warnings as the copy; the toast offers Show in Finder.
 */
export async function saveTerminalOutput(src: CopySource, id: string | null): Promise<boolean> {
  const target = id ?? src.front?.() ?? null
  if (target === null) { toast({ title: C.unavailable, tone: 'neutral' }); return false }
  const r = await src.readText(target, { kind: 'scrollback' }).catch(() => null)
  if (!r) { toast({ title: C.unavailable, tone: 'neutral' }); return false }
  if (r.text === '') { toast({ title: C.nothing, tone: 'neutral' }); return false }
  const res: SaveTextResult = await preload().saveTextFile(saveFileName(), r.text).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }))
  if (res.ok) {
    const t = copyToastLines(r, { kind: 'scrollback' })
    toast({ title: 'Saved terminal output', description: `${res.path}\n${t.description}`, tone: t.tone, action: { label: showHereLabel(uiPlatform()), onClick: () => { void preload().revealInFinder(res.path) } } })
    return true
  }
  if (!res.ok && res.canceled !== true) toast({ title: "Couldn't save the terminal output", description: res.message, tone: 'error' })
  return false
}

/**
 * ticket 304: any other text a Copy… puts on the clipboard (the session as Markdown): same plain-text write, same toast
 * lines (counts, size warning, secrets notice), text unchanged.
 */
export async function copyPlainText(text: string, what: string): Promise<boolean> {
  if (text.trim() === '') { toast({ title: TERMINAL_COPY.copy.nothing, tone: 'neutral' }); return false }
  try {
    await navigator.clipboard.writeText(text)
  } catch (e) {
    toast({ title: `Couldn't copy ${what.toLowerCase()}`, description: e instanceof Error ? e.message : String(e), tone: 'error' })
    return false
  }
  const lines = text.split('\n').length
  const t = copyToastLines({ text, lines, chars: text.length, capped: false, scrollbackLimit: 0, alt: false }, { kind: 'screen' })
  toast({ title: `Copied ${what}`, description: t.description, tone: t.tone })
  return true
}

/** The Copy… menu: the same entries in the terminal's toolbar, the Chat menu and (as commands) ⌘K. */
export function terminalCopyEntries(src: CopySource, id: string | null): MenuEntry[] {
  const target = id ?? src.front?.() ?? null
  const run = (scope: CopyScope) => () => { void copyTerminalOutput(src, target, scope) }
  const hasSel = target !== null && src.hasSelection?.(target) === true
  const S = C.scopes
  return [
    { kind: 'item', id: 'copy-scrollback', label: S.scrollback.label, description: S.scrollback.hint, icon: Copy, keys: keysFor('terminal.copyOutput'), onSelect: run({ kind: 'scrollback' }) },
    ...TERMINAL_COPY.lastLines.map((n): MenuEntry => ({ kind: 'item', id: `copy-last-${n}`, label: C.lastLabel(n), icon: Rows3, onSelect: run({ kind: 'lastLines', count: n }) })),
    { kind: 'item', id: 'copy-screen', label: S.screen.label, description: S.screen.hint, icon: Rows3, onSelect: run({ kind: 'screen' }) },
    { kind: 'item', id: 'copy-selection', label: S.selection.label, description: hasSel ? S.selection.hint : S.selection.none, icon: TextSelect, disabled: !hasSel, onSelect: run({ kind: 'selection' }) },
    { kind: 'separator', id: 'copy-sep' },
    { kind: 'item', id: 'copy-save', label: C.saveLabel, description: C.saveHint, icon: Save, onSelect: () => { void saveTerminalOutput(src, target) } },
    { kind: 'separator', id: 'copy-sep-select' },
    { kind: 'item', id: 'copy-select-all', label: C.selectAllLabel, icon: MousePointer2, description: C.selectHint, onSelect: () => { if (target !== null) src.selectAll(target) } },
  ]
}
