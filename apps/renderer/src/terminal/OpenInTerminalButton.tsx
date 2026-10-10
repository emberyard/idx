// STUB: replaced by subsystem E at merge (same props).
import { SquareTerminal } from 'lucide-react';
import type { StubTerminalOpenParams } from './terminal-registry.js';

export interface OpenInTerminalButtonProps {
  session: { id: string; projectId: string; providerSessionId?: string | undefined };
  projectPath: string;
  remoteControl?: boolean | undefined;
  onOpen(t: { terminalId: string; open: Omit<StubTerminalOpenParams, 'terminalId'> }): void;
}

export function OpenInTerminalButton({ session, projectPath, remoteControl = false, onOpen }: OpenInTerminalButtonProps) {
  return (
    <button
      type="button"
      disabled={session.providerSessionId === undefined}
      onClick={() => onOpen({
        terminalId: crypto.randomUUID(),
        open: { projectId: session.projectId, cwd: projectPath, cols: 80, rows: 24, launch: { type: 'claude-handoff', sessionId: session.id, remoteControl } },
      })}
    >
      <SquareTerminal aria-hidden />
      Open in terminal
    </button>
  );
}
