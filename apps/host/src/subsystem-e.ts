/**
 * Subsystem E entry point (terminals, files, Gemini driver). `startHost` calls `registerSubsystemE(subsystemEContextFrom(host))`
 * so a host started with no flags serves terminal.*, files.* and runs Gemini sessions. `profile.list` stays A's (router).
 */
import { DEFAULT_PROFILE_ID } from '@idx/protocol/config';
import type { DriverRegistry } from '@idx/protocol/driver';
import type { RpcServer } from '@idx/protocol/rpc/server';
import { nodePtySpawn, type SpawnFn } from '@idx/salvage-pty';
import type { Log } from './context.js';
import { FilesService } from './files/files-service.js';
import { FilesWatcher } from './files/files-watcher.js';
import { revealPath, type ExecFn } from './files/reveal.js';
import type { HandoffTarget } from './sessions/session-service.js';
import type { HostContext } from './start-host.js';
import { createGeminiDriverFactory } from './terminal/gemini-driver-factory.js';
import { TerminalService } from './terminal/terminal-service.js';

export interface SubsystemEContext {
  /** A's RPC server: handlers are validated against the protocol schemas; `broadcast` is the event fan-out. */
  server: Pick<RpcServer, 'handle' | 'broadcast'>;
  /** Pauses the chat SDK driver (one-writer rule) and returns what the terminal must resume. */
  pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>;
  /** Profile env from A's profile store (personal = {}). */
  profileEnv(profileId: string | undefined): Record<string, string>;
  /** Model alias of the session's profile, for Gemini launches without an explicit model. */
  profileModelFor?: ((sessionId: string) => string | undefined) | undefined;
  projectIdFor?: ((sessionId: string) => string) | undefined;
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined;
  log?: Log | undefined;
  spawn?: SpawnFn | undefined;
  exec?: ExecFn | undefined;
}

export interface SubsystemE {
  terminals: TerminalService;
  files: FilesService;
  watcher: FilesWatcher;
  /** Drivers this subsystem provides; startHost merges them into the SessionService registry. */
  drivers: DriverRegistry;
  dispose(): Promise<void>;
}

const ok = { ok: true as const };

export function registerSubsystemE(ctx: SubsystemEContext): SubsystemE {
  const log: Log = ctx.log ?? (() => undefined);
  const terminals = new TerminalService({
    spawn: ctx.spawn ?? nodePtySpawn,
    emit: (event, payload) => ctx.server.broadcast(event, payload),
    profileEnv: async (id) => ctx.profileEnv(id),
    pauseChatForHandoff: (sid) => ctx.pauseChatForHandoff(sid),
    onClaudeSession: ctx.onClaudeSession,
  });
  const files = new FilesService();
  const watcher = new FilesWatcher((e) => ctx.server.broadcast('files.changed', e), undefined, log);

  // Params arrive already parsed by the server against the one protocol schema; results are validated on the way out.
  ctx.server.handle('terminal.open', (p) => terminals.open(p));
  ctx.server.handle('terminal.write', (p) => { terminals.write(p.terminalId, p.data); return ok; });
  ctx.server.handle('terminal.resize', (p) => { terminals.resize(p.terminalId, p.cols, p.rows); return ok; });
  ctx.server.handle('terminal.close', (p) => { terminals.close(p.terminalId); return ok; });
  ctx.server.handle('files.tree', (p) => files.tree(p));
  ctx.server.handle('files.read', (p) => files.read(p));
  ctx.server.handle('files.watch', (p) => watcher.set(p.root, p.on));
  ctx.server.handle('files.reveal', async (p) => { await revealPath(p, ctx.exec); return ok; });

  return {
    terminals, files, watcher,
    drivers: {
      gemini: createGeminiDriverFactory(terminals, { projectIdFor: ctx.projectIdFor, profileModelFor: ctx.profileModelFor }),
    },
    async dispose() { terminals.closeAll(); await watcher.closeAll(); },
  };
}

/** Builds the context from A's running host: rpc server, profile store, session service. */
export function subsystemEContextFrom(
  host: Pick<HostContext, 'server' | 'profiles' | 'sessions' | 'deps'>,
  extra: Partial<Pick<SubsystemEContext, 'spawn' | 'exec' | 'onClaudeSession'>> = {},
): SubsystemEContext {
  return {
    server: host.server,
    pauseChatForHandoff: (sessionId) => host.sessions.pauseForHandoff(sessionId),
    profileEnv: (profileId) => ({ ...host.profiles.get(profileId ?? DEFAULT_PROFILE_ID).env }),
    profileModelFor: (sessionId) => host.profiles.get(host.sessions.get(sessionId).profileId).model,
    projectIdFor: (sessionId) => host.sessions.get(sessionId).projectId,
    log: host.deps.log,
    ...extra,
  };
}
