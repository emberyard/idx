import { QUIT_GUARD } from '@idx/protocol/config-desktop';
import { IPC } from '../shared/ipc';
import type { AttentionNotifier } from './attention/notifier';
import { toHostInfo } from './host/endpoint';
import type { HostApi } from './host/host-api';
import type { HostEndpoint, HostSupervisor } from './host/supervisor';
import type { Log } from './log';
import type { UpdaterController } from './updater/updater';
import type { WindowHint, WindowManager } from './windows/window-manager';
import type { WindowPersister } from './windows/persister';

export interface StartupDeps {
  supervisor: Pick<HostSupervisor, 'start' | 'onReady' | 'ready' | 'retryNow'>;
  host: Pick<HostApi, 'connect' | 'onEvent'>;
  windows: Pick<WindowManager, 'restore' | 'broadcast' | 'openEarly' | 'send' | 'hint'>;
  /** Last launch's first window (id + bounds), so the early window opens where it was. */
  windowHint: { read(): WindowHint | null; write(hint: WindowHint): void };
  /** From here on the preload bootstrap hands out the host endpoint (windows are restored and registered). */
  markWindowsReady(): void;
  attention: Pick<AttentionNotifier, 'refresh'>;
  updater: Pick<UpdaterController, 'start'>;
  installMenu(): void;
  registerIpc(): void;
  /** How long to wait for the first ready host before asking the user. */
  firstReadyTimeoutMs: number;
  /** Show "host failed to start" (with recent host output) and resolve with the user's choice. */
  hostStartFailed(): Promise<'retry' | 'quit'>;
  log: Log;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
  ]).finally(() => { clearTimeout(timer); });
}

/** Waits for the first ready host; on timeout asks the user (Retry restarts the host now). Null = quit. */
async function firstEndpoint(d: StartupDeps): Promise<HostEndpoint | null> {
  let endpoint = await withTimeout(d.supervisor.start(), d.firstReadyTimeoutMs);
  while (endpoint === null) {
    d.log('error', `host not ready after ${d.firstReadyTimeoutMs}ms`);
    if ((await d.hostStartFailed()) === 'quit') return null;
    d.supervisor.retryNow();
    endpoint = await withTimeout(d.supervisor.ready(), d.firstReadyTimeoutMs);
  }
  return endpoint;
}

/** Resolves false when the user chose Quit because the host never started. */
export async function startApp(d: StartupDeps): Promise<boolean> {
  d.registerIpc(); // handlers exist before any renderer can invoke (Yantra known-bug: restore raced IPC)
  d.installMenu();
  // IDX-30: paint the first window while the host boots (it shows "Starting…" and hydrates on hostChanged).
  const early = d.windows.openEarly(d.windowHint.read());
  const endpoint = await firstEndpoint(d);
  if (endpoint === null) return false;
  d.host.connect(endpoint);
  d.supervisor.onReady((ep) => {
    d.host.connect(ep);
    d.windows.broadcast(IPC.hostChanged, toHostInfo(ep));
  });
  d.host.onEvent('attention.changed', () => { void d.attention.refresh(); });
  const r = await d.windows.restore();
  d.log('info', `restored ${r.opened} window(s), skipped ${r.skipped}`);
  d.markWindowsReady();
  // The early window's preload ran before the host was ready; this hands it the endpoint (others got it at bootstrap).
  d.windows.send(early, IPC.hostChanged, toHostInfo(endpoint));
  const hint = d.windows.hint();
  if (hint) d.windowHint.write(hint);
  await d.attention.refresh();
  d.updater.start();
  return true;
}

export interface ShutdownDeps {
  /** Records the first window's id + bounds for the next launch's early window. */
  saveHint(): void;
  windows: Pick<WindowManager, 'setQuitting'>;
  persister: Pick<WindowPersister, 'flush'>;
  supervisor: Pick<HostSupervisor, 'stop'>;
  host: Pick<HostApi, 'close'> & Partial<Pick<HostApi, 'snapshotRunState'>>;
  log?: (msg: string) => void;
}

export function createShutdown(d: ShutdownDeps): { run(): Promise<void>; readonly done: boolean } {
  let running: Promise<void> | null = null;
  let done = false;
  return {
    run() {
      running ??= (async () => {
        d.saveHint();
        d.windows.setQuitting();
        await d.persister.flush();
        // IDX-422: the run-state snapshot is written BEFORE the host stops its chats; a slow or failing host never blocks the quit.
        await withTimeout(Promise.resolve().then(() => d.host.snapshotRunState?.()).catch((err: unknown) => { d.log?.(`run-state snapshot failed: ${String(err)}`); }), QUIT_GUARD.snapshotTimeoutMs);
        await d.supervisor.stop();
        d.host.close();
        done = true;
      })();
      return running;
    },
    get done() { return done; },
  };
}
