import { IPC } from '../shared/ipc';
import type { AttentionNotifier } from './attention/notifier';
import { toHostInfo } from './host/endpoint';
import type { HostApi } from './host/host-api';
import type { HostSupervisor } from './host/supervisor';
import type { Log } from './log';
import type { UpdaterController } from './updater/updater';
import type { WindowManager } from './windows/window-manager';
import type { WindowPersister } from './windows/persister';

export interface StartupDeps {
  supervisor: Pick<HostSupervisor, 'start' | 'onReady'>;
  host: Pick<HostApi, 'connect' | 'onEvent'>;
  windows: Pick<WindowManager, 'restore' | 'broadcast'>;
  attention: Pick<AttentionNotifier, 'refresh'>;
  updater: Pick<UpdaterController, 'start'>;
  installMenu(): void;
  registerIpc(): void;
  log: Log;
}

export async function startApp(d: StartupDeps): Promise<void> {
  d.registerIpc(); // handlers exist before any renderer can invoke (Yantra known-bug: restore raced IPC)
  d.installMenu();
  const endpoint = await d.supervisor.start();
  d.host.connect(endpoint);
  d.supervisor.onReady((ep) => {
    d.host.connect(ep);
    d.windows.broadcast(IPC.hostChanged, toHostInfo(ep));
  });
  d.host.onEvent('attention.changed', () => { void d.attention.refresh(); });
  const r = await d.windows.restore();
  d.log('info', `restored ${r.opened} window(s), skipped ${r.skipped}`);
  await d.attention.refresh();
  d.updater.start();
}

export interface ShutdownDeps {
  windows: Pick<WindowManager, 'setQuitting'>;
  persister: Pick<WindowPersister, 'flush'>;
  supervisor: Pick<HostSupervisor, 'stop'>;
  host: Pick<HostApi, 'close'>;
}

export function createShutdown(d: ShutdownDeps): { run(): Promise<void>; readonly done: boolean } {
  let running: Promise<void> | null = null;
  let done = false;
  return {
    run() {
      running ??= (async () => {
        d.windows.setQuitting();
        await d.persister.flush();
        await d.supervisor.stop();
        d.host.close();
        done = true;
      })();
      return running;
    },
    get done() { return done; },
  };
}
