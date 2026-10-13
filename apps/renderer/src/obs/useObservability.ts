import { useEffect } from 'react';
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
    const off = preload().obs.onNotice((n) => showFailureNotice(n.where, n.message));
    return () => { off(); };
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
