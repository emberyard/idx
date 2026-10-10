/**
 * Subsystem E entry point (terminals, files, profiles). Builder A's `startHost({ register })` hook calls
 * `registerSubsystemE(ctx)`; this module never imports host core (router/db/sessions), it only receives callbacks.
 */
import { nodePtySpawn, type SpawnFn } from '@idx/salvage-pty'
import {
  FilesReadParamsSchema, FilesRevealParamsSchema, FilesTreeParamsSchema, FilesWatchParamsSchema,
  TerminalCloseParamsSchema, TerminalOpenParamsSchema, TerminalResizeParamsSchema, TerminalWriteParamsSchema,
} from '@idx/protocol'
import type { DriverRegistry } from '@idx/protocol/driver'
import { FilesService } from './files/files-service.js'
import { FilesWatcher } from './files/files-watcher.js'
import { revealPath, type ExecFn } from './files/reveal.js'
import { ProfileStore } from './profiles/profile-store.js'
import type { HandoffTarget } from './terminal/launch-plan.js'
import { createGeminiDriverFactory } from './terminal/gemini-driver-factory.js'
import { TerminalService } from './terminal/terminal-service.js'

/** Minimal surface of the host RPC server this subsystem needs (adapt A's router to it). */
export interface RpcRegistrar {
  handle(method: string, handler: (params: unknown) => Promise<unknown>): void
  emit(event: string, payload: unknown): void
}

export interface SubsystemEContext {
  rpc: RpcRegistrar
  /** Pauses the chat SDK driver (one-writer rule) and returns what the terminal must resume. */
  pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined
  onDimsChanged?: ((terminalId: string, cols: number, rows: number) => void) | undefined
  /** Maps a session id to its project (Gemini PTYs are tagged with it). */
  projectIdFor?: ((sessionId: string) => string) | undefined
  profilesPath?: string | undefined
  spawn?: SpawnFn | undefined
  exec?: ExecFn | undefined
}

export interface SubsystemE {
  terminals: TerminalService
  files: FilesService
  watcher: FilesWatcher
  profiles: ProfileStore
  /** Drivers this subsystem provides; merge into the host DriverRegistry (A owns 'claude'). */
  drivers: DriverRegistry
  dispose(): Promise<void>
}

export function registerSubsystemE(ctx: SubsystemEContext): SubsystemE {
  const profiles = new ProfileStore(ctx.profilesPath)
  const terminals = new TerminalService({
    spawn: ctx.spawn ?? nodePtySpawn,
    emit: (e) => ctx.rpc.emit('terminal.data', e),
    profileEnv: (id) => profiles.envFor(id),
    pauseChatForHandoff: (sid) => ctx.pauseChatForHandoff(sid),
    onClaudeSession: ctx.onClaudeSession,
    onDimsChanged: ctx.onDimsChanged,
  })
  const files = new FilesService()
  const watcher = new FilesWatcher((e) => ctx.rpc.emit('files.changed', e))
  const ok = { ok: true as const }

  ctx.rpc.handle('terminal.open', async (raw) => terminals.open(TerminalOpenParamsSchema.parse(raw)))
  ctx.rpc.handle('terminal.write', async (raw) => { const p = TerminalWriteParamsSchema.parse(raw); terminals.write(p.terminalId, p.data); return ok })
  ctx.rpc.handle('terminal.resize', async (raw) => { const p = TerminalResizeParamsSchema.parse(raw); terminals.resize(p.terminalId, p.cols, p.rows); return ok })
  ctx.rpc.handle('terminal.close', async (raw) => { terminals.close(TerminalCloseParamsSchema.parse(raw).terminalId); return ok })
  ctx.rpc.handle('files.tree', async (raw) => files.tree(FilesTreeParamsSchema.parse(raw)))
  ctx.rpc.handle('files.read', async (raw) => files.read(FilesReadParamsSchema.parse(raw)))
  ctx.rpc.handle('files.watch', async (raw) => { const p = FilesWatchParamsSchema.parse(raw); return watcher.set(p.root, p.on) })
  ctx.rpc.handle('files.reveal', async (raw) => { await revealPath(FilesRevealParamsSchema.parse(raw), ctx.exec); return ok })
  ctx.rpc.handle('profile.list', async () => ({ profiles: await profiles.listPublic() }))

  return {
    terminals, files, watcher, profiles,
    drivers: { gemini: createGeminiDriverFactory(terminals, { projectIdFor: ctx.projectIdFor }) },
    async dispose() { terminals.closeAll(); await watcher.closeAll() },
  }
}
