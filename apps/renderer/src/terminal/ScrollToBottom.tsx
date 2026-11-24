import { ArrowDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TERMINAL_SCROLL } from '@idx/protocol/config'
import { Button, Tooltip } from '../ui'
import type { ViewportState } from './terminal-registry.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

/** ticket 319: shown only while the terminal is scrolled up; says so when new output arrived below. Never over the program's text at rest. */
export function ScrollToBottom({ terminalId }: { terminalId: string }) {
  const registry = useTerminalRegistry()
  const [v, setV] = useState<ViewportState>({ atBottom: true, newOutput: false })
  useEffect(() => registry.onViewport(terminalId, setV), [registry, terminalId])
  if (v.atBottom) return null
  return (
    <Tooltip bare describe={false} label={TERMINAL_SCROLL.hint}>
    <Button size="xs" variant="outline" data-testid="terminal-scroll-bottom" aria-description={TERMINAL_SCROLL.hint}
      className="absolute bottom-3 right-5 layer-sticky shadow-none" onClick={() => { registry.scrollToBottom(terminalId); registry.focus(terminalId) }}>
      <ArrowDown aria-hidden />{v.newOutput ? TERMINAL_SCROLL.labelNew : TERMINAL_SCROLL.label}
    </Button>
    </Tooltip>
  )
}
