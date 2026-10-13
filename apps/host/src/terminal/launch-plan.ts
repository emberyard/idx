import { buildClaudeLaunchCommand, buildExecLine } from '@idx/salvage-pty'
import type { TerminalOpenParams } from '@idx/protocol'
import type { HandoffTarget } from '../sessions/session-service.js'

export type { HandoffTarget }
export interface LaunchPlan { cwd: string; profileId: string | undefined; launchLine: string | undefined; captureClaude: boolean }
export interface LaunchDeps {
  pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>
  /**
   * IDX-68: an account's CLI sign-in. `assign` holds only non-secret vars (config folders, flags) and `unset` the
   * inherited ones that would outrank the account; both are also put on the command line, so a login shell's rc
   * files cannot change which account signs in. Secrets never go on a command line.
   */
  accountLogin?: ((accountId: string) => Promise<{ file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[] }>) | undefined
}

/** `exec command /usr/bin/env -u A K=V file args…` (env(1): -u removes, K=V sets, then runs the command). */
export function accountLoginLine(l: { file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[] }): string {
  return buildExecLine('/usr/bin/env', [...l.unset.flatMap((k) => ['-u', k]), ...Object.entries(l.assign).map(([k, v]) => `${k}=${v}`), l.file, ...l.args])
}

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
      if (t.kind === 'gemini') {
        // `gemini:<uuid>` → gemini --resume; an Antigravity chat (`agy:<uuid>`) → agy --conversation.
        const m = /^(gemini|agy):(.+)$/.exec(t.providerSessionId)
        const [bin, flag] = m?.[1] === 'agy' ? ['agy', '--conversation'] : ['gemini', '--resume']
        return { cwd: t.cwd, profileId: t.profileId ?? p.profileId, launchLine: buildExecLine(bin, [flag, m?.[2] ?? t.providerSessionId]), captureClaude: false }
      }
      return {
        cwd: t.cwd, profileId: t.profileId ?? p.profileId,
        launchLine: buildClaudeLaunchCommand({ resumeId: t.providerSessionId, remoteControl: launch.remoteControl }),
        captureClaude: false,
      }
    }
    case 'command':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: buildExecLine(launch.file, launch.args), captureClaude: false }
    case 'account-login': {
      if (!deps.accountLogin) throw new Error('Account sign-in is not available in this host')
      const l = await deps.accountLogin(launch.accountId)
      return { cwd: p.cwd, profileId: launch.accountId, launchLine: accountLoginLine(l), captureClaude: false }
    }
  }
}
