import { QUIT_GUARD } from '@idx/protocol/config-desktop';
import type { HostInfo } from '../shared/bridge';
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
  /** The menu-bar counts. Absent in tests that only start the windows. */
  menuBar?: { refresh(): void | Promise<void> };
  updater: Pick<UpdaterController, 'start'>;
  installMenu(): void;
  registerIpc(): void;
  /** How long to wait for the first ready host before asking the user. */
  firstReadyTimeoutMs: number;
  /**
   * Show "host failed to start" (with recent host output) and resolve with the user's choice. IDX-550: `ready` resolves if the host
   * comes up while the screen is showing (a slow start, or Retry's own); the screen then closes and this resolves 'ready'.
   */
  hostStartFailed(ready: Promise<unknown>): Promise<'retry' | 'quit' | 'ready'>;
  /**
   * IDX-549: the host exited asking for the person (exit 78: a database it will not open as it is). `next()` resolves at each such
   * exit; `handle()` shows the Recovery screen and resolves with the person's decision, after which the host is already being started again.
   */
  fatal?: { next(): Promise<unknown>; handle(): Promise<'retry' | 'quit'> };
  log: Log;
  /**
   * A local host restart must not move a window that is on another machine.
   * When omitted, every window still receives the local endpoint.
   */
  deliverHost?(info: HostInfo): void;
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
  const FATAL = Symbol('fatal');
  // The fatal promise is taken before the host starts, so an exit that comes before the first ready is never missed.
  const wait = (p: Promise<HostEndpoint>, fatal: Promise<unknown> | undefined): Promise<HostEndpoint | null | typeof FATAL> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), d.firstReadyTimeoutMs); });
    const racers: Array<Promise<HostEndpoint | null | typeof FATAL>> = [p, timeout];
    if (fatal) racers.push(fatal.then(() => FATAL));
    return Promise.race(racers).finally(() => { clearTimeout(timer); });
  };
  let fatalP = d.fatal?.next();
  let endpoint = await wait(d.supervisor.start(), fatalP);
  while (endpoint === null || endpoint === FATAL) {
    if (endpoint === FATAL) {
      d.log('error', 'host stopped: its database needs the person; showing the Recovery screen');
      const again = d.fatal!.next(); // taken before the answer, so a second refusal right after the host restarts is not missed
      if ((await d.fatal!.handle()) === 'quit') return null;
      fatalP = again;
      endpoint = await wait(d.supervisor.ready(), fatalP);
      continue;
    }
    d.log('error', `host not ready after ${d.firstReadyTimeoutMs}ms`);
    const choice = await d.hostStartFailed(d.supervisor.ready());
    if (choice === 'quit') return null;
    if (choice === 'retry') d.supervisor.retryNow();
    fatalP = d.fatal?.next();
    endpoint = await wait(d.supervisor.ready(), fatalP);
  }
  return endpoint;
}

/** Resolves false when the user chose Quit because the host never started. */
export async function startApp(d: StartupDeps): Promise<boolean> {
  d.registerIpc(); // handlers exist before any renderer can invoke (Yantra known-bug: restore raced IPC)
  d.installMenu();
  // IDX-30: paint the first window while the host boots (it shows "Starting…" and hydrates on hostChanged).
  d.windows.openEarly(d.windowHint.read());
  const endpoint = await firstEndpoint(d);
  if (endpoint === null) return false;
  d.host.connect(endpoint);
  const deliver = (ep: HostEndpoint): void => {
    const info = toHostInfo(ep);
    if (d.deliverHost) d.deliverHost(info);
    else d.windows.broadcast(IPC.hostChanged, info);
  };
  d.supervisor.onReady((ep) => { d.host.connect(ep); deliver(ep); });
  d.host.onEvent('attention.changed', () => { void d.attention.refresh(); void d.menuBar?.refresh(); });
  const r = await d.windows.restore();
  d.log('info', `restored ${r.opened} window(s), skipped ${r.skipped}`);
  d.markWindowsReady();
  // Any window whose page loaded before this got no host at bootstrap (the early one, New Window, a restored one): all of them hear it now.
  deliver(endpoint);
  const hint = d.windows.hint();
  if (hint) d.windowHint.write(hint);
  await d.attention.refresh();
  void d.menuBar?.refresh();
  d.updater.start();
  return true;
}

export interface ShutdownDeps {
  /** Records the first window's id + bounds for the next launch's early window. */
  saveHint(): void;
  windows: Pick<WindowManager, 'setQuitting'>;
  persister: Pick<WindowPersister, 'flush'>;
  supervisor: Pick<HostSupervisor, 'stop'> & Partial<Pick<HostSupervisor, 'leave'>>;
  host: Pick<HostApi, 'close'> & Partial<Pick<HostApi, 'snapshotRunState'>>;
  log?: (msg: string) => void;
  /** Drops local port forwards. Does not stop a host on another machine. */
  releaseRemotes?: () => Promise<void>;
}

/** `keepEngine` (IDX-1838): the windows go, the engine and its chats keep running; nothing is marked interrupted. */
export function createShutdown(d: ShutdownDeps): { run(opts?: { keepEngine?: boolean }): Promise<void>; readonly done: boolean } {
  let running: Promise<void> | null = null;
  let done = false;
  return {
    run(opts = {}) {
      running ??= (async () => {
        try {
          d.saveHint();
          d.windows.setQuitting();
          await d.persister.flush();
          if (opts.keepEngine === true && d.supervisor.leave) { d.supervisor.leave(); return; }
          // IDX-422: the run-state snapshot is written BEFORE the host stops its chats; a slow or failing host never blocks the quit.
          await withTimeout(Promise.resolve().then(() => d.host.snapshotRunState?.()).catch((err: unknown) => { d.log?.(`run-state snapshot failed: ${String(err)}`); }), QUIT_GUARD.snapshotTimeoutMs);
          await d.supervisor.stop();
        } catch (err) {
          d.log?.(`shutdown failed: ${String(err)}`);
        } finally {
          try { d.host.close(); } catch (err) { d.log?.(`host close failed: ${String(err)}`); }
          await d.releaseRemotes?.().catch((err: unknown) => { d.log?.(`remote release failed: ${String(err)}`); });
          done = true;
        }
      })();
      return running;
    },
    get done() { return done; },
  };
}
