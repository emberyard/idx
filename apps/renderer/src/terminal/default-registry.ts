import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import { TERMINAL, TERMINAL_FIND } from '@idx/protocol/config'
import { oscLinkHandler } from './link-handler.js'
import { fontsReady } from './fonts-gate.js'
import { createRendererLoader, webglContextLost } from './renderer-addon.js'
import { fileLinkProvider, type FileLinkDeps } from './file-links.js'
import { type FileDeps, type FindOptions, type SearchLike, TerminalRegistry, type XtermLike } from './terminal-registry.js'
import { createRpcTransport, type HostClient } from './transport.js'
import { installRecoveryTriggers } from './recovery-triggers.js'
import { cssVarReader, readTerminalAppearance, type TerminalAppearance } from './xterm-appearance.js'

export interface DefaultRegistryOptions {
  files?: FileDeps | undefined
  /** ticket 115 / ticket 294: a click on a URL in the terminal (`otherWay`: ⌘ held). The app decides where it opens. */
  openLink?: ((url: string, otherWay: boolean) => void) | undefined
  /** ticket 294: the URL under the pointer (null when it leaves), for the right-click menu. */
  onLinkHover?: ((url: string | null) => void) | undefined
  /** ticket 322 */
  copyOnSelect?: { enabled(): boolean; copy(text: string): void } | undefined
  /** ticket 320: steps (px) added to the design font size (Terminal text bigger / smaller). */
  fontStep?: (() => number) | undefined
  /** ticket 316: lines of scrollback for a terminal created now (Settings ▸ General ▸ Terminal history). */
  scrollback?: (() => number) | undefined
  /** ticket 317: file paths in output (`src/a.ts:12`): resolve, check and open them the way chat file links do. Absent = no path links. */
  fileLinks?: Omit<FileLinkDeps, 'ctx'> | undefined
}

export function createDefaultRegistry(client: HostClient, o: DefaultRegistryOptions = {}): TerminalRegistry {
  const appearance = (): TerminalAppearance => {
    const a = readTerminalAppearance(cssVarReader())
    if (a.fontSize !== undefined) a.fontSize = Math.max(TERMINAL.fontMin, a.fontSize + (o.fontStep?.() ?? 0))
    return a
  }
  const loadWebgl = createRendererLoader({
    maxWebgl: TERMINAL.maxWebglContexts,
    make: () => new WebglAddon(),
    onScreen: (term) => (term as unknown as { element?: HTMLElement }).element?.isConnected === true,
    probe: (term) => webglContextLost((term as unknown as { element?: HTMLElement }).element),
    maxAutoRebuilds: TERMINAL.recovery.maxAutoRebuilds,
    autoRebuildWindowMs: TERMINAL.recovery.autoRebuildWindowMs,
  })
  const registry = new TerminalRegistry({
    transport: createRpcTransport(client),
    fontsReady: () => fontsReady(),
    appearance,
    files: o.files,
    copyOnSelect: o.copyOnSelect,
    loadRenderer: (term) => loadWebgl(term),
    createTerminal: (ctx) => {
      const a = appearance()
      const term = new Terminal({
        allowProposedApi: true,
        cursorBlink: false,
        // ticket 304: while a program has the mouse (Claude's TUI, tmux, vim) Option-drag still selects text (xterm 6: `shouldForceSelection` = altKey on macOS).
        macOptionClickForcesSelection: true,
        // ticket 1658: OSC 8 links never reach xterm's native confirm box; they follow the app's link rule.
        linkHandler: oscLinkHandler(o.openLink, o.onLinkHover),
        scrollback: o.scrollback?.() ?? TERMINAL.scrollbackLines,
        theme: a.theme,
        ...(a.fontFamily !== undefined ? { fontFamily: a.fontFamily } : {}),
        ...(a.fontSize !== undefined ? { fontSize: a.fontSize } : {}),
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      // ticket 115: Unicode 11 widths (emoji, CJK, box drawing as modern TUIs like Claude Code measure them; xterm's default is v6).
      term.loadAddon(new Unicode11Addon())
      term.unicode.activeVersion = '11'
      // ticket 294: a click opens a URL the way Settings says, ⌘-click the other way (a drag still selects).
      if (o.openLink) {
        const open = o.openLink
        const hover = o.onLinkHover
        term.loadAddon(new WebLinksAddon((ev, uri) => open(uri, ev.metaKey), hover ? { hover: (_e, text) => hover(text), leave: () => hover(null) } : undefined))
      }
      if (o.fileLinks) term.registerLinkProvider(fileLinkProvider(term, { ...o.fileLinks, ctx }))
      // ticket 315: find in the whole scrollback; match colours are tokens read when a search runs (they follow the theme).
      const addon = new SearchAddon({ highlightLimit: TERMINAL_FIND.highlightLimit })
      term.loadAddon(addon)
      const withColours = (o?: FindOptions) => {
        const v = cssVarReader()
        const match = v('--terminal-find-match').trim()
        const active = v('--terminal-find-active').trim()
        const ruler = v('--terminal-find-ruler').trim()
        return { ...o, ...(match && active && ruler ? { decorations: { matchBackground: match, matchOverviewRuler: ruler, activeMatchBackground: active, activeMatchColorOverviewRuler: ruler } } : {}) }
      }
      const search: SearchLike = {
        findNext: (q, o) => addon.findNext(q, withColours(o)),
        findPrevious: (q, o) => addon.findPrevious(q, withColours(o)),
        clearDecorations: () => { addon.clearDecorations(); addon.clearActiveDecoration() },
        onDidChangeResults: (cb) => addon.onDidChangeResults(cb),
      }
      return { term: term as unknown as XtermLike, fit, search }
    },
  })
  const refresh = (): void => registry.restyle()
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style', 'data-look', 'data-tone'] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh)
  installRecoveryTriggers(registry, TERMINAL.recovery) // ticket 462: focus, visibility, wake, display change
  return registry
}
