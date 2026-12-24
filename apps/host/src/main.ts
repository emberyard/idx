#!/usr/bin/env node
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { headlessTokenPath, hostTokenOk } from '@idx/protocol/remote-host';
import { APPROVALS, HOST_ORPHAN, HOST_RPC_SCOPE, COMPOSER, COVERAGE_FLUSH_MS, NEXT_STEPS, ENV_DATA_DIR, HEADLESS, hostUrl, GROK_CLI, ENV_FAKE_DRIVER, ENV_SECRETS_PROVIDER_STDIN, SECRETS, scrubClaudeSessionEnv } from '@idx/protocol/config';
import { readClaudeDefaults } from './claude/user-settings.js';
import { ShellEnvService } from './env/shell-env.js';
import { setLoginEnvReady } from './env/login-shell.js';
import { defaultAccountProbe, defaultCodexProbe, defaultCursorProbe, defaultKimiProbe, defaultOpenCodeProbe, defaultDrivers, defaultGeminiProbe, defaultGrokProbe, defaultModelProbe, defaultTitleCall, defaultUsageReader } from './drivers.js';
import { installLastResortHandlers } from './last-resort.js';
import { readLines } from './secrets/stdin-token.js';
import { startHost } from './start-host.js';
import { handleStartFailure } from './startup-failure.js';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { children } from '@idx/protocol/proc';
import { hostObservability } from './observability.js';
import { HOST_VERSION } from './version.js';
import { hostDataPaths, idxPathsFromRoot } from '@idx/protocol/config';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { historyImageSaver } from './sessions/history-images.js';
import { parseHostArgs } from './headless/options.js';
import { checkHealth } from './headless/health.js';
import { detachAndWait } from './headless/detach.js';
import { HostAlreadyRunningError, readLock } from './lockfile.js';
import { startOrphanWatch } from './lifecycle/orphan-watch.js';
import { engineMayStay } from './lifecycle/engine-stays.js';
import { ENGINE_STAYS } from '@idx/protocol/config-engine';
import { headlessSecretsKey } from './secrets/headless-key.js';

// IDX-774: Node writes NODE_V8_COVERAGE only on a normal exit. The live harness stops this process by signal, so flush on a timer while coverage is on.
if (process.env.NODE_V8_COVERAGE) {
  const flush = () => { try { process.getBuiltinModule('v8').takeCoverage(); } catch { /* coverage not active */ } };
  const timer = setInterval(flush, COVERAGE_FLUSH_MS);
  timer.unref();
}

// IDX-701 B1: `idx-host --headless --data <dir> --bind <addr>` runs the host on its own (Linux box, remote machine).
// Without --headless nothing changes: the desktop spawns this file and talks to it over loopback.
const args = parseHostArgs(process.argv.slice(2), process.env, homedir());
if (args.kind === 'help' || args.kind === 'error') {
  if (args.kind === 'error') process.stderr.write(`idx-host: ${args.message}\n`);
  process.stderr.write(`${REMOTE_HOST.usage}\n${HEADLESS.copy.usage}\n`);
  process.exit(args.kind === 'error' ? 2 : 0);
}
if (args.kind === 'health') {
  const result = await checkHealth(args.address, args.port);
  process.stdout.write(result.body);
  process.exit(result.ok ? 0 : 1);
}
if (args.kind === 'headless' && args.options.detach) {
  if (args.options.port === 0) {
    process.stderr.write(`idx-host: ${REMOTE_HOST.copy.detachPort}\n`);
    process.exit(2);
  }
  const detached = await detachAndWait({
    execPath: process.execPath,
    execArgv: process.execArgv,
    script: process.argv[1] ?? '',
    argv: process.argv.slice(2),
    address: args.options.bind,
    port: args.options.port,
  });
  if (!detached.ok) {
    process.stderr.write(`idx-host: ${detached.message}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ type: 'detached', port: args.options.port })}\n`);
  process.exit(0);
}
const headless = args.kind === 'headless' ? args.options : null;

// Switch test (13 Oct): never inherit a Claude Code session's identity (IDX started from inside one); every Claude this
// host starts (chats, terminals, the model probe) gets a clean env and keeps its transcript.
const scrubbed = scrubClaudeSessionEnv(process.env);
if (scrubbed.length > 0) console.error(`[idx-host] removed inherited Claude Code session env: ${scrubbed.join(', ')}`);

// IDX-34: the desktop's one-time provider token arrives on stdin (never in env, where `ps eww` would show it).
// IDX-1334: the host's full RPC token comes the same way, as the next line, and is never written to host.json.
const wantProvider = !headless && process.env[ENV_SECRETS_PROVIDER_STDIN] === '1';
const wantHostToken = !headless && process.env[HOST_RPC_SCOPE.tokenStdinEnv] === '1';
const stdinLines = wantProvider || wantHostToken
  ? await readLines(process.stdin, (wantProvider ? 1 : 0) + (wantHostToken ? 1 : 0), Math.max(SECRETS.providerStdinTimeoutMs, HOST_RPC_SCOPE.tokenStdinTimeoutMs))
  : [];
const secretsProviderToken = wantProvider ? stdinLines[0] : undefined;
const stdinHostToken = wantHostToken ? stdinLines[wantProvider ? 1 : 0] : undefined;
const hostToken = stdinHostToken !== undefined && hostTokenOk(stdinHostToken) ? stdinHostToken : undefined;
if (wantHostToken && hostToken === undefined) console.error('[idx-host] no usable connection token on stdin; made a new one (nothing can connect with the full token)');
delete process.env[ENV_SECRETS_PROVIDER_STDIN];
delete process.env[HOST_RPC_SCOPE.tokenStdinEnv];
const dataDir = headless?.dataDir ?? process.env[ENV_DATA_DIR];
// IDX-67: structured, rotated, redacted host log (`logs/host.jsonl`) and error records (`diagnostics/errors.jsonl`).
const obs = hostObservability(dataDir ? idxPathsFromRoot(dataDir) : hostDataPaths(homedir(), process.platform, process.env), HOST_VERSION);
let starting = true;
const stopNow = (code: number): void => { process.stdout.write('', () => process.exit(code)); setTimeout(() => process.exit(code), DB_SAFETY.exitFlushMs).unref(); };
installLastResortHandlers(process, obs.log, obs.record, { starting: () => starting, exit: stopNow });

// Dock launch fix: launchd gave us `/usr/bin:/bin:/usr/sbin:/sbin`. Merge the user's login-shell env (PATH, nvm,
// Homebrew, locale) into process.env; every child env is built from process.env. The session markers are scrubbed
// again after the merge, so the shell cannot bring them back.
// IDX-96: the login shell takes ~1 s, so it no longer blocks startup: the host serves the UI at once, and everything
// that spawns a child or looks a CLI up on PATH awaits `loginEnvReady()` first (see env/login-shell.ts).
const shellEnv = new ShellEnvService({ target: process.env, log: obs.log });
setLoginEnvReady(shellEnv.refresh());

// IDX-46: the Claude driver spawns whatever `claude` the host resolved; with the real driver every Claude launch
// first checks that one exists (the fake driver needs none).
let host!: Awaited<ReturnType<typeof startHost>>;
try {
  host = await startHost({
    logRepeats: obs,
    // A fresh folder keeps Run without asking as a choice on each chat. IDX_AUTONOMOUS_DEFAULT=1 writes the old first-run choice.
    autonomousDefault: process.env.IDX_AUTONOMOUS_DEFAULT === '1',
    drivers: ({ claudeCli, settings, paths, labs, shipHold, shipHoldOnly, selfKillWarn }) => defaultDrivers(process.env, { saveImage: historyImageSaver(join(paths.root, COMPOSER.imageStoreDir)), claudeExecutable: () => claudeCli.currentPath(), claudeVersion: (path) => claudeCli.versionOf(path), macAutomationAllowed: () => settings.get().agentsControlMacApps === true, agentProgressSummaries: () => settings.get().agentProgressSummaries !== false, promptSuggestions: () => labs.state(NEXT_STEPS.labId) !== 'off', chrome: () => settings.get().claudeChrome ?? (process.env.IDX_CLAUDE_CHROME_DEFAULT !== '0'), bypassPolicy: (sessionId) => ({ askSecrets: true, alwaysAsk: settings.get().approvalAlwaysAsk ?? [], heldCategories: settings.get().approvalBypassHeld ?? BYPASS_HELD.defaultHeld, shipHold: (tool, input) => shipHold(sessionId, tool, input), shipHoldOnly: (tool, input) => shipHoldOnly(sessionId, tool, input), selfKillWarn }) }),
    claudePreflight: process.env[ENV_FAKE_DRIVER] !== '1',
    // IDX-63: new chats start like a terminal `claude` (defaultMode, thinking summaries, Remote Control at startup).
    ...(process.env[ENV_FAKE_DRIVER] === '1' ? {} : { claudeDefaults: () => readClaudeDefaults(), checkTranscripts: true }),
    modelProbe: ({ claudeCli, paths }) => defaultModelProbe(process.env, { ensureClaude: () => claudeCli.ensure(), cwd: paths.root }),
    // IDX-1763: chat titles from a light Claude model on the person's own plan (no tools, empty scratch folder); absent under the fake driver.
    titleCall: ({ claudeCli, paths }) => defaultTitleCall(process.env, { ensureClaude: () => claudeCli.ensure(), dataRoot: paths.root }),
    accountProbe: ({ claudeCli, paths }) => defaultAccountProbe(process.env, { ensureClaude: () => claudeCli.ensure(), cwd: paths.root }),
    // IDX-747: plan usage with no chat (the SDK's experimental usage call); absent under the fake driver.
    usageReader: ({ claudeCli, paths, resolveLaunch }) => defaultUsageReader(process.env, { ensureClaude: () => claudeCli.ensure(), cwd: paths.root, resolveLaunch }),
    // A fake-driver run lists nothing from a real agent. Those probes start the real binary.
    ...(process.env[ENV_FAKE_DRIVER] === '1' ? {} : {
    geminiProbe: ({ geminiCli, paths }) => defaultGeminiProbe(process.env, { geminiPath: () => geminiCli.path(), dataRoot: paths.root }),
    // IDX-532: Grok and Cursor lists with no chat and no prompt (initialize + session/new in an empty folder, then killed).
    grokProbe: ({ grokCli, settings, paths }) => defaultGrokProbe(process.env, {
      grokPath: () => grokCli.path(), dataRoot: paths.root, clientVersion: HOST_VERSION,
      extraEnv: () => (settings.get().grokUseClaudeSetup === true ? {} : { ...GROK_CLI.leanEnv }),
    }),
    codexProbe: ({ codexCli, paths, modes }) => defaultCodexProbe(process.env, { codexPath: () => codexCli.path(), dataRoot: paths.root, clientVersion: HOST_VERSION, modes }),
    kimiProbe: ({ kimiCli, paths }) => defaultKimiProbe(process.env, { kimiPath: () => kimiCli.path(), dataRoot: paths.root, clientVersion: HOST_VERSION }),
    opencodeProbe: ({ opencodeCli, paths }) => defaultOpenCodeProbe(process.env, { opencodePath: () => opencodeCli.path(), dataRoot: paths.root, clientVersion: HOST_VERSION }),
    cursorProbe: ({ cursorCli, paths }) => defaultCursorProbe(process.env, { cursorPath: () => cursorCli.path(), dataRoot: paths.root, clientVersion: HOST_VERSION }),
    }),
    shellEnv, secretsProviderToken, ...(dataDir ? { dataDir } : {}), ...(hostToken ? { token: hostToken } : {}),
    log: obs.log, errors: obs.errors,
    ...(headless ? {
      headless: true, bind: headless.bind, port: headless.port,
      // IDX-1334: an explicit --token stays off disk; a token the host makes itself goes to its own owner-only file outside the data folder
      // (`~/.config/idx-host/<data folder>.token`), which the ssh flow reads. Never host.json.
      ...(headless.token ? { token: headless.token } : { tokenFile: headlessTokenPath(homedir(), headless.dataDir) }),
      secretsSelfProvide: () => headlessSecretsKey({
        root: headless.dataDir, mode: headless.secrets,
        warn: (m) => { process.stderr.write(`[idx-host] ${m}\n`); obs.log(m); },
      }),
    } : {}),
  });
} catch (err) {
  starting = false; // the failure is handled here, not by the last-resort catch
  if (headless && err instanceof HostAlreadyRunningError && err.lock) {
    process.stdout.write(`${JSON.stringify({ type: 'already', port: err.lock.port })}\n`);
    process.exit(0);
  }
  stopNow(handleStartFailure(err, { dataDir: dataDir ?? hostDataPaths(homedir(), process.platform, process.env).root, log: obs.log, stdout: (line) => process.stdout.write(line) }));
  await new Promise<never>(() => undefined); // wait for the exit; nothing below runs
}
starting = false;
// The only stdout line on a good start. The desktop supervisor matches on pid; the token is read from the 0600 lockfile, never printed.
process.stdout.write(`${JSON.stringify({ type: 'ready', port: host.port, pid: process.pid })}\n`);
if (headless) {
  // Never the token: it is in its owner-only file (~/.config/idx-host/<data folder>.token), or the person gave it with --token.
  const where = hostUrl(host.port, '', headless.bind).replace(/\?token=$/, '');
  process.stderr.write(`[idx-host] headless host ${HOST_VERSION} listening on ${where} (data ${headless.dataDir}; token in ~/.config/idx-host, owner-only)\n`);
}

// IDX-158: last resort if the host exits without close() (an uncaught error path): no CLI group outlives it.
process.on('exit', () => { children.killAllNow(); });

const shutdown = (signal: string): void => {
  obs.log(`host stopping (${signal})`);
  void host.close().finally(() => process.exit(0));
};
// IDX-1334: a desktop-started host that lost its desktop keeps running while work is live (a relaunched desktop adopts it, as before) and
// closes cleanly HOST_ORPHAN.graceMs after the last work ends; at once if another live pid owns host.json or an older desktop knocks.
// The full rule and why: lifecycle/orphan-watch.ts.
if (!headless) {
  const startPpid = process.ppid;
  startOrphanWatch({
    ...HOST_ORPHAN, ...(engineMayStay() ? { graceMs: ENGINE_STAYS.graceMs } : {}), startPpid, selfPid: process.pid, now: Date.now, log: obs.log,
    ppid: () => process.ppid,
    fullClients: () => host.context.server.fullClientCount(),
    busy: () => host.busy(),
    oldDesktopKnocked: () => host.oldDesktopKnocked(),
    lockPid: () => readLock(host.paths.lockfile)?.pid ?? null,
    alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } },
    stop: (why) => shutdown(`orphan: ${why}`),
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
