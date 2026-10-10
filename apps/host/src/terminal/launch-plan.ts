import { buildClaudeLaunchCommand, buildExecLine } from '@idx/salvage-pty'
import type { TerminalOpenParams } from '@idx/protocol'

export interface HandoffTarget { providerSessionId: string; cwd: string; profileId?: string | undefined }
export interface LaunchPlan { cwd: string; profileId: string | undefined; launchLine: string | undefined; captureClaude: boolean }
export interface LaunchDeps { pauseChatForHandoff(sessionId: string): Promise<HandoffTarget> }

export async function planLaunch(p: TerminalOpenParams, deps: LaunchDeps): Promise<LaunchPlan> {
  const launch = p.launch ?? { type: 'shell' as const }
  switch (launch.type) {
    case 'shell':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: undefined, captureClaude: false }
    case 'claude':
      return {
        cwd: p.cwd, profileId: p.profileId,
        launchLine: buildClaudeLaunchCommand({ resumeId: launch.resumeId, remoteControl: launch.remoteControl }),
        captureClaude: launch.resumeId === undefined,
      }
    case 'claude-handoff': {
      // One-writer rule (spec §6): the chat driver is paused before the terminal resumes the session.
      const t = await deps.pauseChatForHandoff(launch.sessionId)
      return {
        cwd: t.cwd, profileId: t.profileId ?? p.profileId,
        launchLine: buildClaudeLaunchCommand({ resumeId: t.providerSessionId, remoteControl: launch.remoteControl }),
        captureClaude: false,
      }
    }
    case 'command':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: buildExecLine(launch.file, launch.args), captureClaude: false }
  }
}
