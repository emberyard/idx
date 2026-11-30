import { SquareTerminal } from 'lucide-react'
import { TERMINAL } from '@idx/protocol/config'
import type { TerminalOpenParamsInput } from '@idx/protocol/schemas'
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm'
import { Button } from '../ui/Button'
import { Tooltip } from '../ui/Tooltip'

export interface OpenInTerminalButtonProps {
  session: { id: string; projectId: string; providerSessionId?: string | undefined }
  projectPath: string
  remoteControl?: boolean | undefined
  onOpen(t: { terminalId: string; open: Omit<TerminalOpenParamsInput, 'terminalId'> }): void
}

/** Host pauses the chat driver, then runs `claude --resume <providerSessionId>` (spec §6 one-writer rule). */
export function OpenInTerminalButton({ session, projectPath, remoteControl = false, onOpen }: OpenInTerminalButtonProps) {
  const ready = session.providerSessionId !== undefined
  // ticket 63: one writer at a time: a short heads-up before the chat moves to the terminal (can be turned off).
  const handoff = useOpenInTerminalConfirm()
  // ticket 1191: the not-started hint is the kit tooltip on a wrapper (a disabled button takes no pointer).
  const notStarted = 'The chat has not started yet'
  const button = (
    <Button
      variant="outline"
      size="sm"
      disabled={!ready}
      aria-description={ready ? undefined : notStarted}
      onClick={() => handoff.confirm(() => onOpen({
        terminalId: crypto.randomUUID(),
        open: {
          projectId: session.projectId, cwd: projectPath,
          cols: TERMINAL.defaultCols, rows: TERMINAL.defaultRows, // replaced by the fitted size before spawn
          launch: { type: 'claude-handoff', sessionId: session.id, remoteControl },
        },
      }))}
    >
      <SquareTerminal aria-hidden />
      Open in terminal
    </Button>
  )
  return (
    <>
    {ready ? button : <Tooltip label={notStarted}>{button}</Tooltip>}
    {handoff.dialog}
    </>
  )
}
