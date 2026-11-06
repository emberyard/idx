import { useCallback, useEffect, useState } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { alertSupport, readEnv, subscribePush, unsubscribePush, type AlertSupport } from '../alerts';
import { usePhone } from '../store';
import { RpcNote } from '../parts/RpcNote';
import { Header, Section } from '../parts/ui';
import { Skeleton } from './Home';

const A = PHONE_REMOTE.app;
const C = PHONE_REMOTE.push.copy;
/** The gateway replaces this with the calling phone's own id (a phone never names another). */
const SELF = 'self';
/** This page reaches the phone through Web Push (a native app would subscribe its own channel through the same calls). */
const CHANNEL = 'webpush' as const;

const SUPPORT_LINE: Record<Exclude<AlertSupport, 'ok'>, string> = {
  'needs-https': A.alertsNeedHttps, 'needs-home-screen': A.alertsNeedHomeScreen, unsupported: A.alertsUnsupported, denied: A.alertsDenied,
};

function Toggle({ label, checked, disabled, onChange, testId }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="row toggle">
      <span className="row-main"><span className="row-label">{label}</span></span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** IDX-624 S2: this phone's alerts: turn on (permission + subscription), which kinds, Reset, a test alert, turn off. */
export function AlertsScreen({ support: given }: { support?: AlertSupport }) {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const [state, setState] = useState<PhoneAlerts | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const support = given ?? alertSupport(readEnv());

  const load = useCallback(() => { void conn.call('phone.alerts.get', { deviceId: SELF }).then(setState, (e: unknown) => setError(e instanceof Error ? e.message : String(e))); }, [conn]);
  useEffect(() => { if (online) load(); }, [online, load]);

  const run = async (f: () => Promise<PhoneAlerts | void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const next = await f();
      if (next) setState(next);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(m === 'denied' ? A.alertsDenied : m);
    }
    setBusy(false);
  };
  const turnOn = () => run(async () => {
    if (!state) return;
    const sub = await subscribePush(state.publicKey);
    return conn.call('phone.alerts.subscribe', { deviceId: SELF, channel: CHANNEL, subscription: sub as unknown as Record<string, unknown> });
  });
  const turnOff = () => run(async () => { await unsubscribePush(); return conn.call('phone.alerts.unsubscribe', { deviceId: SELF, channel: CHANNEL }); });
  const set = (patch: { enabled?: boolean; kinds?: Partial<Record<PhoneAlertKind, boolean>>; reset?: true }) => run(() => conn.call('phone.alerts.set', { deviceId: SELF, ...patch }));
  const test = () => run(async () => {
    const r = await conn.call('phone.alerts.test', { deviceId: SELF });
    if (r.sent) setNote(A.alertsTestSent);
    else setError(r.status ? C.failed(r.status) : C.notSubscribed);
    return conn.call('phone.alerts.get', { deviceId: SELF });
  });

  const problem = state?.problem === 'gone' ? C.gone : typeof state?.problem === 'number' ? C.failed(state.problem) : null;

  return (
    <main className="screen" data-testid="alerts">
      <Header back title={C.title} />
      <div className="form">
        <p className="muted">{C.help}</p>
        {support !== 'ok' ? <p className="error-text" role="alert" data-testid="alerts-support">{SUPPORT_LINE[support]}</p> : null}
        {online && !state && !error ? <Skeleton rows={2} /> : null}
        {!online && !state ? <p className="empty" data-testid="alerts-offline">{PHONE_WEB.copy.mac.unknown}</p> : null}
        {problem ? <p className="error-text" role="alert">{problem}</p> : null}
        {state && support === 'ok' && !state.subscribed ? (
          <button type="button" className="btn btn-primary btn-wide" data-testid="alerts-on" disabled={busy || !online} onClick={() => void turnOn()}>{busy ? A.alertsTurningOn : A.alertsOn}</button>
        ) : null}
        {state?.subscribed && support === 'ok' ? <p className="muted" role="status" data-testid="alerts-live">{A.alertsLive}</p> : null}
      </div>
      {state?.subscribed ? (
        <Section title={A.alerts} action={state.custom ? <button type="button" className="btn btn-small" data-testid="alerts-reset" disabled={busy || !online} onClick={() => void set({ reset: true })}>{A.alertsReset}</button> : undefined}>
          <ul className="list">
            <li><Toggle label={C.enabled} checked={state.enabled} disabled={busy || !online} testId="alerts-enabled" onChange={(v) => void set({ enabled: v })} /></li>
            {PHONE_REMOTE.push.kinds.map((k) => (
              <li key={k}><Toggle label={C.kindLabel[k]} checked={state.kinds[k]} disabled={busy || !online || !state.enabled} testId={`alerts-kind-${k}`} onChange={(v) => void set({ kinds: { [k]: v } })} /></li>
            ))}
          </ul>
        </Section>
      ) : null}
      {state?.subscribed ? (
        <div className="form">
          <button type="button" className="btn btn-wide" data-testid="alerts-test" disabled={busy || !online} onClick={() => void test()}>{A.alertsTest}</button>
          <button type="button" className="btn btn-quiet btn-wide" data-testid="alerts-off" disabled={busy || !online} onClick={() => void turnOff()}>{A.alertsOff}</button>
        </div>
      ) : null}
      <div className="form">
        {note ? <p className="muted" role="status" data-testid="alerts-note">{note}</p> : null}
        {error ? <RpcNote raw={error} testID="alerts-error" /> : null}
      </div>
    </main>
  );
}
