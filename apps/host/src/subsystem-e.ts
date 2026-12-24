/**
 * Subsystem E entry point (terminals, files, Gemini driver). `startHost` calls `registerSubsystemE(subsystemEContextFrom(host))`
 * so a host started with no flags serves terminal.*, files.* and runs Gemini sessions. `profile.list` stays A's (router).
 */
import { CLAUDE_HOOKS, CODE_MODE, DAY_MS, DATA_PERMISSIONS, DEFAULT_PROFILE_ID, FILE_ERRORS, GEMINI_TERMINAL, TERMINAL } from '@idx/protocol/config';
import { OutputIdle, type ActivityKind } from './terminal/output-idle.js';
import { ClaudeHookServer, HookSignals, type HookSignal } from './terminal/claude-hooks.js';
import { accountCustomModels } from './accounts/account-env.js';
import type { AccountService } from './accounts/account-service.js';
import type { DriverRegistry } from '@idx/protocol/driver';
import { INTERNAL_CLIENT, type RpcServer } from '@idx/protocol/rpc/server';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodePtySpawn, TerminalStore, type SpawnFn } from '@idx/salvage-pty';
import { trackedPtySpawn } from './proc/child-registry.js';
import type { Log } from './context.js';
import { invalid } from './errors.js';
import { FilesService, NotAFileError, PathOutsideRootError, fileErrorKind } from './files/files-service.js';
import { FilesWatcher, WatchRootError } from './files/files-watcher.js';
import { GitStatusService } from './files/git-status.js';
import { convertImage, type RunFn } from './files/image-convert.js';
import { ProjectRootGuard } from './files/project-roots.js';
import { revealPath, type ExecFn } from './files/reveal.js';
import type { Which } from '@idx/adapter-gemini';
import type { LabsService } from './labs/labs-service.js';
import type { SettingsService } from './settings/settings-service.js';
import type { GeminiCliService } from './gemini/gemini-cli-service.js';
import type { HandoffTarget } from './sessions/session-service.js';
import type { HostContext } from './start-host.js';
import { createGeminiDriverFactory, type GeminiAcpWiring } from './terminal/gemini-driver-factory.js';
import { TerminalService, type TtyProbe } from './terminal/terminal-service.js';
import { createTtyProbe } from './terminal/tty-probe.js';

export interface SubsystemEContext {
  /** A's RPC server: handlers are validated against the protocol schemas; `broadcast` is the event fan-out. */
  server: Pick<RpcServer, 'handle' | 'broadcast'>;
  /** Pauses the chat SDK driver (one-writer rule) and returns what the terminal must resume. */
  pauseChatForHandoff(sessionId: string, terminalId?: string): Promise<HandoffTarget>;
  /** IDX-496: a new terminal tab was opened (not a reattach or a restore), for the usage ledger. */
  onTerminalOpened?: ((projectId: string) => void) | undefined;
  /** IDX-1446: IDX started an agent CLI in a tab (open with a Claude launch, or Resume / Run again): idle chat CLIs over the limit stop, then memory may warn. Never for a reattach. */
  onAgentTerminal?: ((terminalId: string) => void | Promise<unknown>) | undefined;
  /** IDX-1883: a window pressed Return in this tab. */
  onPersonLine?: ((terminalId: string) => void) | undefined;
  /** IDX-77: a terminal tab closed or exited (a chat it held comes back). */
  onTerminalEnded?: ((terminalId: string) => void) | undefined;
  /** Plaintext profile env from A's profile store (personal = {}); decrypts saved secrets (IDX-34). */
  profileEnv(profileId: string | undefined): Promise<Record<string, string>>;
  /** IDX-68: inherited vars the account removes from a terminal's env. */
  profileEnvUnset?: ((profileId: string | undefined) => Promise<readonly string[]>) | undefined;
  /** IDX-287: the shared MCP servers file of an account, for terminal launches of Claude (`--mcp-config`). */
  claudeMcpConfig?: ((profileId: string | undefined) => Promise<string | undefined>) | undefined;
  /** IDX-1566: the Claude in Chrome setting. */
  claudeChrome?: (() => boolean) | undefined;
  /** IDX-1540: the Code Mode Labs switch. */
  codeMode?: ((projectId: string) => boolean) | undefined;
  /** IDX-68: metered accounts need the project's confirm before their env reaches a terminal. */
  checkConsent?: ((profileId: string | undefined, projectId: string) => void) | undefined;
  /** IDX-68: an account's CLI sign-in (`account-login` terminals). */
  accountLogin?: ((accountId: string, logout?: boolean) => Promise<{ file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[]; cwd?: string | undefined }>) | undefined;
  /** Model alias of the session's profile, for Gemini launches without an explicit model. */
  profileModelFor?: ((sessionId: string) => string | undefined) | undefined;
  projectIdFor?: ((sessionId: string) => string) | undefined;
  /** IDX-38: Gemini chats over ACP (absent = terminal-only Gemini). */
  geminiAcp?: GeminiAcpWiring | undefined;
  /** Paths of the registered projects: the only roots files.* may touch (path jail). */
  projectRoots(): readonly string[];
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined;
  /** IDX-116: Claude Code's hook signals from a terminal tab (the chat it holds shows them). */
  onTerminalSignal?: ((terminalId: string, signal: HookSignal) => void) | undefined;
  /** IDX-1669: a Claude launch line was typed into a tab (IDX hooks will report when it is up). */
  onTerminalAgentTyped?: ((terminalId: string) => void) | undefined;
  /** IDX-416: working / finished derived from a hook-less CLI's terminal output (Gemini, agy). */
  onTerminalActivity?: ((terminalId: string, kind: ActivityKind) => void) | undefined;
  log?: Log | undefined;
  /** IDX-69: the data folder; terminal tabs are saved under `terminals/` (absent = tabs are not saved, e.g. tests). */
  dataDir?: string | undefined;
  probe?: TtyProbe | undefined;
  spawn?: SpawnFn | undefined;
  exec?: ExecFn | undefined;
  /** Ticket 1788: how the picture converter runs `sips` (tests give a fake). */
  convertRun?: RunFn | undefined;
  /** IDX-690: how a terminal Gemini chat finds `gemini` / `agy` (absent = the user's login shell). Tests pass a fake so no real shell runs. */
  geminiWhich?: Which | undefined;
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

/** Expected user errors become InvalidParams; anything else stays an internal error (logged by the server). */
async function asInvalid<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PathOutsideRootError || err instanceof WatchRootError || err instanceof NotAFileError) throw invalid(err.message);
    const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined;
    // ENOENT, EACCES, EISDIR… and Node's argument errors (e.g. a NUL byte in a path: ERR_INVALID_ARG_VALUE).
    if (err instanceof Error && typeof code === 'string' && (/^E[A-Z]+$/.test(code) || code.startsWith('ERR_INVALID_ARG'))) {
      throw invalid(err.message);
    }
    throw err;
  }
}

export function registerSubsystemE(ctx: SubsystemEContext): SubsystemE {
  const log: Log = ctx.log ?? (() => undefined);
  const store = ctx.dataDir === undefined ? undefined : new TerminalStore(join(ctx.dataDir, TERMINAL.persistDirName), {
    maxChars: TERMINAL.persistMaxChars, maxAgeMs: TERMINAL.persistMaxAgeDays * DAY_MS, maxEntries: TERMINAL.persistMaxEntries,
  }, DATA_PERMISSIONS.fileMode);
  try {
    const dropped = store?.prune() ?? [];
    if (dropped.length > 0) log(`dropped ${dropped.length} saved terminal(s) past retention`);
  } catch (err) {
    log('saved terminals sweep failed', err);
  }
  // IDX-116: hooks only where a data folder exists (the real host); tests that want them pass dataDir.
  let terminalsRef: TerminalService | null = null;
  const signals = new HookSignals((terminalId, signal) => {
    if (signal.kind === 'session') terminalsRef?.claudeSession(terminalId, signal.providerSessionId);
    try { ctx.onTerminalSignal?.(terminalId, signal); } catch (err) { log('terminal signal failed', err); }
  });
  const hookServer = ctx.dataDir === undefined ? null : new ClaudeHookServer((e) => signals.event(e));
  if (hookServer) void hookServer.start(join(ctx.dataDir!, CLAUDE_HOOKS.settingsFile)).catch((err: unknown) => log('claude hook server failed to start (terminal claude runs without IDX hooks)', err));
  const idle = new OutputIdle((terminalId, kind) => { try { ctx.onTerminalActivity?.(terminalId, kind); } catch (err) { log('terminal activity failed', err); } });
  const terminals = new TerminalService({
    store,
    activity: { input: (id, data) => idle.input(id, data), output: (id, n, text) => idle.output(id, n, text), forget: (id) => idle.forget(id) },
    ...(hookServer ? { hooks: {
      settingsPath: () => hookServer.settingsPath,
      tokenFor: (id: string) => hookServer.tokenFor(id),
      forget: (id: string) => { hookServer.revoke(id); signals.forget(id); },
      input: (id: string, data: string) => signals.input(id, data),
    } } : {}),
    // Real probes only for real PTYs (a test's fake pid must never be looked up on this Mac).
    probe: ctx.probe ?? (store && !ctx.spawn ? createTtyProbe() : undefined),
    // IDX-158: real shells are tracked (reaped after a crash; a kill that does not take is followed by SIGKILL).
    spawn: ctx.spawn ?? trackedPtySpawn(nodePtySpawn),
    emit: (event, payload) => ctx.server.broadcast(event, payload),
    profileEnv: (id) => ctx.profileEnv(id),
    profileEnvUnset: ctx.profileEnvUnset,
    checkConsent: ctx.checkConsent,
    accountLogin: ctx.accountLogin,
    claudeMcpConfig: ctx.claudeMcpConfig,
    codeMode: ctx.codeMode,
    claudeChrome: ctx.claudeChrome,
    pauseChatForHandoff: (sid, tid) => ctx.pauseChatForHandoff(sid, tid),
    onEnded: ctx.onTerminalEnded,
    onClaudeSession: ctx.onClaudeSession,
    onAgentTyped: ctx.onTerminalAgentTyped,
    ...(ctx.dataDir === undefined ? {} : { launchDir: join(ctx.dataDir, TERMINAL.launchScriptDirName) }),
  });
  terminalsRef = terminals;
  const agentStarted = (id: string): void => {
    if (!terminals.tabs().some((t) => t.id === id && t.agentLaunch)) return;
    void Promise.resolve().then(() => ctx.onAgentTerminal?.(id)).catch((err: unknown) => log('agent terminal budget check failed', err));
  };
  const files = new FilesService();
  const gitStatus = new GitStatusService();
  const watcher = new FilesWatcher((e) => { if (e.changes.length > 0) gitStatus.invalidate(e.root); ctx.server.broadcast('files.changed', e); }, undefined, log);

  // Params arrive already parsed by the server against the one protocol schema; results are validated on the way out.
  ctx.server.handle('terminal.open', async (p) => {
    if (p.terminalId === undefined && p.restore !== true) ctx.onTerminalOpened?.(p.projectId);
    const r = await terminals.open(p, { persist: true });
    // IDX-1446: a new tab that runs an agent counts in the live-agent budget (a reattach is not new; a saved tab comes back as a plain shell).
    if (!r.reattached) agentStarted(r.terminalId);
    return r;
  });
  ctx.server.handle('terminal.write', (p, client) => {
    // ticket 1862: a window must learn its keys reach nothing (the host restarted, or the shell ended).
    if (!terminals.has(p.terminalId)) throw new RpcError(RpcErrorCode.NotFound, START_FAILURE.copy.terminalEnded);
    terminals.write(p.terminalId, p.data);
    // IDX-1883: Return from a window is the person's message to a chat open in this tab.
    if (client.clientId !== INTERNAL_CLIENT.clientId && p.data.includes('\r')) ctx.onPersonLine?.(p.terminalId);
    return ok;
  });
  ctx.server.handle('terminal.resize', (p) => { terminals.resize(p.terminalId, p.cols, p.rows); return ok; });
  ctx.server.handle('terminal.close', (p) => { terminals.close(p.terminalId); return ok; });
  ctx.server.handle('terminal.rerun', async (p) => { if (await terminals.rerun(p.terminalId, p.again === true)) agentStarted(p.terminalId); return ok; });
  ctx.server.handle('terminal.clear', (p) => { terminals.clearScrollback(p.terminalId); return ok; });
  ctx.server.handle('terminal.foreground', async (p) => ({ command: await terminals.foreground(p.terminalId) }));
  const guard = new ProjectRootGuard(() => ctx.projectRoots());
  ctx.server.handle('files.tree', (p) => asInvalid(async () => files.tree({ ...p, root: await guard.root(p.root) })));
  // Ticket 1780: a failed read says why (data.fileError), so the window shows one plain sentence instead of a guess.
  ctx.server.handle('files.read', async (p) => {
    try { return await files.read({ ...p, root: await guard.root(p.root) }); } catch (err) {
      const kind = fileErrorKind(err);
      if (kind !== null) throw new RpcError(RpcErrorCode.InvalidParams, FILE_ERRORS.copy[kind], { fileError: kind });
      return asInvalid(() => Promise.reject(err));
    }
  });
  // Ticket 1788: HEIC and the like as a PNG (sips, scratch file in the data folder, deleted at once); a failure is a plain reason in the answer.
  ctx.server.handle('files.convertImage', (p) => asInvalid(async () => convertImage({ root: await guard.root(p.root), path: p.path }, { dataDir: ctx.dataDir ?? tmpdir(), ...(ctx.convertRun ? { run: ctx.convertRun } : {}) })));
  ctx.server.handle('files.watch', (p) => asInvalid(async () => watcher.set(await guard.root(p.root), p.on, p.owner)));
  ctx.server.handle('files.watchDirs', (p) => asInvalid(async () => watcher.setDirs(await guard.root(p.root), p.owner, p.dirs)));
  ctx.server.handle('files.gitStatus', (p) => asInvalid(async () => gitStatus.get(await guard.root(p.root))));
  ctx.server.handle('files.reveal', (p) => asInvalid(async () => {
    await revealPath({ ...p, path: await guard.inside(p.path) }, ctx.exec);
    return ok;
  }));

  return {
    terminals, files, watcher,
    drivers: {
      gemini: createGeminiDriverFactory(terminals, { projectIdFor: ctx.projectIdFor, profileModelFor: ctx.profileModelFor, ...(ctx.geminiWhich ? { which: ctx.geminiWhich } : {}) }, ctx.geminiAcp),
    },
    async dispose() { terminals.shutdown(); hookServer?.close(); await watcher.closeAll(); },
  };
}

/** Builds the context from A's running host: rpc server, profile store, session service. */
export function subsystemEContextFrom(
  host: Pick<HostContext, 'server' | 'profiles' | 'projects' | 'sessions' | 'deps'> & { settings?: Pick<SettingsService, 'get'> | undefined; labs?: Pick<LabsService, 'allows'> | undefined; accounts?: Pick<AccountService, 'login'> | undefined; geminiCli?: Pick<GeminiCliService, 'path' | 'choose' | 'agyPath' | 'agyModels'> | undefined; version?: string | undefined; worktrees?: { folders(): string[] } | undefined },
  extra: Partial<Pick<SubsystemEContext, 'spawn' | 'exec' | 'onClaudeSession' | 'onTerminalOpened' | 'onAgentTerminal' | 'onPersonLine' | 'geminiWhich'>> = {},
): SubsystemEContext {
  return {
    server: host.server,
    pauseChatForHandoff: (sessionId, terminalId) => host.sessions.pauseForHandoff(sessionId, terminalId),
    onTerminalEnded: (terminalId) => host.sessions.terminalEnded(terminalId),
    onTerminalSignal: (terminalId, signal) => host.sessions.terminalSignal(terminalId, signal),
    onTerminalAgentTyped: (terminalId) => host.sessions.terminalAgentTyped(terminalId),
    onTerminalActivity: (terminalId, kind) => host.sessions.terminalActivity(terminalId, kind),
    profileEnv: (profileId) => host.profiles.resolveEnv(profileId ?? DEFAULT_PROFILE_ID),
    profileEnvUnset: async (profileId) => (await host.profiles.resolveLaunch(profileId ?? DEFAULT_PROFILE_ID)).unset,
    claudeMcpConfig: async (profileId) => (await host.profiles.resolveLaunch(profileId ?? DEFAULT_PROFILE_ID).catch(() => undefined))?.mcpConfig,
    claudeChrome: () => host.settings?.get().claudeChrome ?? (process.env.IDX_CLAUDE_CHROME_DEFAULT !== '0'),
    codeMode: (projectId) => host.labs?.allows(CODE_MODE.labId, { projectId }) ?? false,
    checkConsent: (profileId, projectId) => host.profiles.requireConsent(profileId ?? DEFAULT_PROFILE_ID, projectId, false),
    ...(host.accounts ? { accountLogin: (id: string, logout?: boolean) => host.accounts!.login(id, logout) } : {}),
    profileModelFor: (sessionId) => host.profiles.get(host.sessions.get(sessionId).profileId).model,
    projectIdFor: (sessionId) => host.sessions.get(sessionId).projectId,
    projectRoots: () => [...host.projects.list().map((p) => p.path), ...(host.worktrees?.folders() ?? [])],
    log: host.deps.log,
    dataDir: host.deps.paths.root,
    ...(host.geminiCli ? { geminiAcp: {
      path: () => host.geminiCli!.path(), choose: (env: Record<string, string>) => host.geminiCli!.choose(env), clientVersion: host.version,
      agyPath: () => host.geminiCli!.agyPath(), agyModels: (env) => host.geminiCli!.agyModels(env),
      customModelsFor: (sessionId: string) => accountCustomModels(host.profiles.get(host.sessions.get(sessionId).profileId)),
      // IDX-238: read per request, so the Labs switch works without a restart.
      terminalsAllowed: (sessionId: string) => host.labs?.allows(GEMINI_TERMINAL.labId, { projectId: host.sessions.get(sessionId).projectId }) ?? false,
    } } : {}),
    ...extra,
  };
}
