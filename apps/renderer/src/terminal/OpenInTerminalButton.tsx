import { SquareTerminal } from 'lucide-react'
import { TERMINAL } from '@idx/protocol/config'
import type { TerminalOpenParamsInput } from '@idx/protocol/schemas'
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm'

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
  return (
    <>
    <button
      type="button"
      disabled={!ready}
      title={ready ? undefined : 'The chat has not started yet'}
      className="inline-flex h-[var(--control-height)] items-center gap-[var(--space-2)] rounded-[var(--control-radius)] px-[var(--control-padding-x)] text-[length:var(--text-sm)] text-[color:var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-[var(--disabled-opacity)]"
      onClick={() => handoff.confirm(() => onOpen({
        terminalId: crypto.randomUUID(),
        open: {
          projectId: session.projectId, cwd: projectPath,
          cols: TERMINAL.defaultCols, rows: TERMINAL.defaultRows, // replaced by the fitted size before spawn
          launch: { type: 'claude-handoff', sessionId: session.id, remoteControl },
        },
      }))}
    >
      <SquareTerminal className="size-[var(--icon-size)]" aria-hidden />
      Open in terminal
    </button>
    {handoff.dialog}
    </>
  )
}
