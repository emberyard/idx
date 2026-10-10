import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { TERMINAL } from '@idx/protocol/config'
import { fontsReady } from './fonts-gate.js'
import { createRendererLoader } from './renderer-addon.js'
import { TerminalRegistry, type XtermLike } from './terminal-registry.js'
import { createRpcTransport, type HostClient } from './transport.js'
import { cssVarReader, readTerminalAppearance } from './xterm-appearance.js'

export function createDefaultRegistry(client: HostClient): TerminalRegistry {
  const loadWebgl = createRendererLoader({ maxWebgl: TERMINAL.maxWebglContexts, make: () => new WebglAddon() })
  const registry = new TerminalRegistry({
    transport: createRpcTransport(client),
    fontsReady: () => fontsReady(),
    loadRenderer: (term) => loadWebgl(term),
    createTerminal: () => {
      const a = readTerminalAppearance(cssVarReader())
      const term = new Terminal({
        allowProposedApi: true,
        cursorBlink: false,
        scrollback: TERMINAL.scrollbackLines,
        theme: a.theme,
        ...(a.fontFamily !== undefined ? { fontFamily: a.fontFamily } : {}),
        ...(a.fontSize !== undefined ? { fontSize: a.fontSize } : {}),
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      return { term: term as unknown as XtermLike, fit }
    },
  })
  const refresh = (): void => registry.applyAppearance(readTerminalAppearance(cssVarReader()))
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh)
  return registry
}
