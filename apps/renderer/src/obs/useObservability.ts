import { RENDERER } from '#config';
import { useEffect } from 'react';
import { lineSaidSince } from '../app/engine';
import { preload } from '../host/preload';
import { productName } from '../lib/productName';
import { useActions, useClient, useIdx } from '../store/context';
import { recordTiming, setOpenDiagnostics, setTimingRecorder, showFailureNotice, useCrashProbe } from './obs';

/**
 * ticket 67 per-window wiring: main's failure notices (host crash, a renderer gone, a main-process error) as the calm
 * toast; in-app timings go to the host's metrics; the first window reports the app's startup time.
 */
export function useObservability(): void {
  const actions = useActions();
  const client = useClient();
  const ready = useIdx((s) => s.boot.status === 'ready');
  useEffect(() => {
    setOpenDiagnostics(() => actions.openSettings('diagnostics'));
    // ticket 2019: a failure of the background service that the line above the message box already said is not said a second time.
    const waiting = new Set<ReturnType<typeof setTimeout>>();
    const off = preload().obs.onNotice((n) => {
      if (n.component.split('.')[0] !== 'host') { showFailureNotice(n.where, n.message); return; }
      const at = Date.now();
      const timer = setTimeout(() => { waiting.delete(timer); if (!lineSaidSince(at)) showFailureNotice(n.where, n.message); }, RENDERER.engine.noticeWaitMs);
      waiting.add(timer);
    });
    return () => { off(); for (const t of waiting) clearTimeout(t); };
  }, [actions]);
  useEffect(() => {
    setTimingRecorder((timing, ms) => { void client.call('metrics.record', { timing, ms }).catch(() => undefined); });
    return () => { setTimingRecorder(null); };
  }, [client]);
  useEffect(() => {
    if (!ready) return;
    void preload().obs.startupMs().then((ms) => { if (ms !== null) recordTiming('startup', ms); });
    // Dev builds only: the live check arms a boundary to throw (a forced renderer error).
    if (productName().endsWith(' Dev')) (window as { __idxObsTest?: unknown }).__idxObsTest = { arm: (label: string) => useCrashProbe.getState().arm(label) };
  }, [ready]);
}
