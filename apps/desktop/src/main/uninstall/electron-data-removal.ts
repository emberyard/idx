import { app } from 'electron';
import { homedir } from 'node:os';
import { UNITS, appIdentity } from '@idx/protocol/config';
import { DATA_REMOVAL } from '@idx/protocol/config-desktop';
import type { DataPlan } from '../../shared/bridge';
import type { Log } from '../log';
import { cleanupScript, dataPlan, startCleanup, type DataIdentity } from './data-removal';
import { hostPid } from './host-pid';

export interface DataRemoval {
  plan(): DataPlan;
  /** Quits IDX; once the quit goes ahead, a detached cleanup removes `plan()` (the quit guard may still ask first). */
  removeAllAndQuit(): { ok: true } | { ok: false; message: string };
}

/** The running app's identity: the flavour whose product name main set with app.setName (index.ts). */
function identity(): DataIdentity {
  const id = [appIdentity('prod'), appIdentity('dev'), appIdentity('nightly')].find((i) => i.productName === app.getName()) ?? appIdentity('prod');
  return { home: homedir(), dataDir: app.getPath('userData'), appId: id.appId, productName: id.productName, dataDirName: id.dataDirName };
}

export function electronDataRemoval(log: Log): DataRemoval {
  return {
    plan: () => dataPlan(identity()),
    removeAllAndQuit() {
      try {
        const id = identity();
        const plan = dataPlan(id);
        // Armed on will-quit, which only fires once the quit really goes ahead (after the host shutdown). The renderer
        // refuses while chats are running, so the "chats are running" quit prompt (which could be cancelled) does not
        // show; if the quit still has not happened after DATA_REMOVAL.armSeconds it is disarmed and nothing is removed.
        const host = hostPid(id.dataDir);
        const run = () => {
          clearTimeout(disarm);
          const pid = startCleanup(cleanupScript(plan, { pids: [process.pid, ...(host ? [host] : [])], appId: id.appId }));
          log('warn', `remove all data: cleanup ${pid ?? '?'} removes ${plan.paths.length} paths + "${plan.keychain.service}" after quit`);
        };
        const disarm = setTimeout(() => { app.removeListener('will-quit', run); log('info', 'remove all data: quit cancelled, nothing removed'); },
          DATA_REMOVAL.armSeconds * UNITS.secondMs);
        app.once('will-quit', run);
        log('warn', `remove all data: confirmed, quitting (${plan.paths.length} paths + Keychain item)`);
        setImmediate(() => app.quit());
        return { ok: true };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}
