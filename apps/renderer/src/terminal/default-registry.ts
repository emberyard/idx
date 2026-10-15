import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { TERMINAL } from '@idx/protocol/config'
import { fontsReady } from './fonts-gate.js'
import { createRendererLoader } from './renderer-addon.js'
import { type FileDeps, TerminalRegistry, type XtermLike } from './terminal-registry.js'
import { createRpcTransport, type HostClient } from './transport.js'
import { cssVarReader, readTerminalAppearance } from './xterm-appearance.js'

export interface DefaultRegistryOptions {
  files?: FileDeps | undefined
  /** ticket 115 / ticket 294: a click on a URL in the terminal (`otherWay`: ⌘ held). The app decides where it opens. */
  openLink?: ((url: string, otherWay: boolean) => void) | undefined
  /** ticket 294: the URL under the pointer (null when it leaves), for the right-click menu. */
  onLinkHover?: ((url: string | null) => void) | undefined
}

export function createDefaultRegistry(client: HostClient, o: DefaultRegistryOptions = {}): TerminalRegistry {
  const loadWebgl = createRendererLoader({ maxWebgl: TERMINAL.maxWebglContexts, make: () => new WebglAddon() })
  const registry = new TerminalRegistry({
    transport: createRpcTransport(client),
    fontsReady: () => fontsReady(),
    files: o.files,
    loadRenderer: (term) => loadWebgl(term),
    createTerminal: () => {
      const a = readTerminalAppearance(cssVarReader())
      const term = new Terminal({
        allowProposedApi: true,
        cursorBlink: false,
        // ticket 304: while a program has the mouse (Claude's TUI, tmux, vim) Option-drag still selects text (xterm 6: `shouldForceSelection` = altKey on macOS).
        macOptionClickForcesSelection: true,
        scrollback: TERMINAL.scrollbackLines,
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
      return { term: term as unknown as XtermLike, fit }
    },
  })
  const refresh = (): void => registry.applyAppearance(readTerminalAppearance(cssVarReader()))
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh)
  return registry
}
