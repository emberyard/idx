import { useCallback, useEffect, useState } from 'react';
import { RpcNote } from '../parts/RpcNote';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { alertSupport, readEnv, subscribePush, unsubscribePush, type AlertSupport } from '../alerts';
import { usePhone } from '../store';
import { Header, Section } from '../parts/ui';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { Button, Notice, Switch } from '../kit';
import { Icon } from '../parts/icons';

const A = PHONE_REMOTE.app;
const C = PHONE_REMOTE.push.copy;
/** The gateway replaces this with the calling phone's own id (a phone never names another). */
const SELF = 'self';
/** This page reaches the phone through Web Push (a native app would subscribe its own channel through the same calls). */
const CHANNEL = 'webpush' as const;

const SUPPORT_LINE: Record<Exclude<AlertSupport, 'ok'>, string> = {
  'needs-https': A.alertsNeedHttps, 'needs-home-screen': A.alertsNeedHomeScreen, unsupported: A.alertsUnsupported, denied: A.alertsDenied,
};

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
    <main className="screen screen-edge" data-testid="alerts">
      <Header back title={C.title} />
      <div className="form">
        <p className="muted">{C.help}</p>
        {support !== 'ok' || !state?.subscribed ? (
          <ol className="list alert-steps" data-testid="alerts-checklist">
            {/* IDX-1256: three steps in one grouped card. Each says if it is done (a tick) or what to do next (its number and its action). */}
            <li className="alert-step" data-done={support !== 'needs-home-screen' || undefined} data-testid="alerts-step-home">
              <span className="alert-step-mark" aria-hidden>{support !== 'needs-home-screen' ? <Icon name="check" /> : 1}</span>
              <div className="alert-step-body">
                <b>Add to Home Screen</b>
                {support === 'needs-home-screen' ? <Notice data-testid="alerts-support">{SUPPORT_LINE[support]}</Notice> : null}
              </div>
            </li>
            <li className="alert-step" data-done={(state?.subscribed && support === 'ok') || undefined} data-testid="alerts-step-allow">
              <span className="alert-step-mark" aria-hidden>{state?.subscribed && support === 'ok' ? <Icon name="check" /> : 2}</span>
              <div className="alert-step-body">
                <b>Allow alerts</b>
                {support === 'denied' ? <p className="error-text" role="status" data-testid="alerts-support">{SUPPORT_LINE.denied}</p> : null}
                {support === 'needs-https' || support === 'unsupported' ? <Notice data-testid="alerts-support">{SUPPORT_LINE[support]}</Notice> : null}
                {support === 'ok' && state && !state.subscribed ? <Button variant="primary" data-testid="alerts-on" disabled={busy || !online} onClick={() => void turnOn()}>{busy ? A.alertsTurningOn : A.alertsOn}</Button> : null}
              </div>
            </li>
            <li className="alert-step" data-done={note ? true : undefined} data-testid="alerts-step-test">
              <span className="alert-step-mark" aria-hidden>{note ? <Icon name="check" /> : 3}</span>
              <div className="alert-step-body">
                <b>Send a test</b>
                <Button data-testid="alerts-test" disabled={busy || !online || !state?.subscribed} onClick={() => void test()}>{A.alertsTest}</Button>
              </div>
            </li>
          </ol>
        ) : null}
        {support !== 'ok' ? <Button data-testid="alerts-retry" disabled={busy || !online} onClick={() => load()}>{PHONE_WORDS.buttons.tryAgain}</Button> : null}
        {problem ? <p className="error-text" role="alert">{problem}</p> : null}

        {state?.subscribed && support === 'ok' ? <p className="muted" role="status" data-testid="alerts-live">{A.alertsLive}</p> : null}
      </div>
      {state?.subscribed ? (
        <Section title={A.alerts} action={state.custom ? <Button small data-testid="alerts-reset" disabled={busy} onClick={() => void set({ reset: true })}>{A.alertsReset}</Button> : undefined}>
          <ul className="list">
            <li><Switch label={C.enabled} checked={state.enabled} disabled={busy} data-testid="alerts-enabled" onChange={(v) => void set({ enabled: v })} /></li>
            {PHONE_REMOTE.push.kinds.map((k) => (
              <li key={k}><Switch label={C.kindLabel[k]} checked={state.kinds[k]} disabled={busy || !state.enabled} data-testid={`alerts-kind-${k}`} onChange={(v) => void set({ kinds: { [k]: v } })} /></li>
            ))}
          </ul>
        </Section>
      ) : null}
      {state?.subscribed ? (
        <div className="form">
          <Button wide data-testid="alerts-test" disabled={busy || !online} onClick={() => void test()}>{A.alertsTest}</Button>
          <Button variant="quiet" wide data-testid="alerts-off" disabled={busy || !online} onClick={() => void turnOff()}>{A.alertsOff}</Button>
        </div>
      ) : null}
      <div className="form">
        {note ? <p className="muted" role="status" data-testid="alerts-note">{note}</p> : null}
        {error ? <RpcNote raw={error} testID="alerts-error" /> : null}
      </div>
    </main>
  );
}
