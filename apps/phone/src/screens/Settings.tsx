import { useEffect, useState } from 'react';
import { PHONE_REMOTE, PRODUCT_NAME } from '@idx/protocol/config';
import { hrefOf, useConn } from '../app';
import { usePhone } from '../store';
import { Header, Section } from '../parts/ui';
import { setTheme, useV2, type ThemeChoice } from '../v2';

const S = PHONE_REMOTE.v2.settings;
const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark'];

/**
 * IDX-746 P7 (lab screen 9): the Mac this phone is paired with and what it reports (version, protocol, whether it answers now), this
 * phone's alerts and its appearance (System default follows the phone). Reads only; pairing and removing a phone stay on the Mac.
 */
export function SettingsScreen() {
  const conn = useConn();
  const state = usePhone((s) => s.conn);
  const host = useV2((s) => s.host);
  const theme = useV2((s) => s.theme);
  const [alerts, setAlerts] = useState<boolean | null>(null);
  useEffect(() => {
    if (state !== 'online') return;
    void conn.call('phone.alerts.get', { deviceId: 'self' }).then((a) => setAlerts(a.subscribed && a.enabled), () => setAlerts(null));
  }, [conn, state]);
  const status = state === 'online' ? S.online : state === 'connecting' ? S.connecting : S.offline;
  return (
    <main className="screen" data-testid="settings-screen">
      <Header back title={S.title} />
      <Section title={S.macs}>
        <ul className="list">
          <li className="row row-column" data-testid="settings-mac">
            <span className="row-title">{S.mac}</span>
            <dl className="facts">
              <dt>{S.status}</dt><dd data-testid="mac-status"><span className={`dot ${state === 'online' ? 'dot-on' : ''}`} aria-hidden /> {status}</dd>
              <dt>{S.address}</dt><dd data-testid="mac-address">{window.location.host}</dd>
              <dt>{S.version}</dt><dd data-testid="mac-version">{host?.version ?? S.unknownValue}</dd>
              <dt>{S.protocol}</dt><dd data-testid="mac-protocol">{host ? String(host.protocol) : S.unknownValue}</dd>
            </dl>
          </li>
        </ul>
        <p className="notice">{S.pairAnotherNote}</p>
      </Section>
      <Section title={S.thisPhone}>
        <ul className="list">
          <li><a className="row" href={hrefOf({ name: 'alerts' })} data-testid="settings-alerts"><span className="row-main"><span className="row-title">{S.alerts}</span></span><span className="notice">{alerts === null ? S.unknownValue : alerts ? S.alertsOn : S.alertsOff}</span></a></li>
          <li className="row row-column">
            <span className="row-title">{S.appearance}</span>
            <div className="pick" role="radiogroup" aria-label={S.appearance}>
              {THEMES.map((t) => <button key={t} type="button" role="radio" aria-checked={theme === t} className="choice" aria-pressed={theme === t} data-testid={`theme-${t}`} onClick={() => setTheme(t)}>{S.themes[t]}</button>)}
            </div>
          </li>
        </ul>
        <p className="notice">{S.alertsFootnote}</p>
      </Section>
      <Section title={S.about}><p className="notice">{PRODUCT_NAME} · {host ? `${S.version} ${host.version}` : S.unknownValue}</p></Section>
    </main>
  );
}
