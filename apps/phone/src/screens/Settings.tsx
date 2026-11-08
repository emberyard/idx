import { useEffect, useState } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { hrefOf, useConn } from '../app';
import { usePhone } from '../store';
import { Header, Section } from '../parts/ui';
import { Icon } from '../parts/icons';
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
  const more = useV2((s) => s.on || !s.checked);
  const [alerts, setAlerts] = useState<boolean | null>(null);
  useEffect(() => {
    if (state !== 'online') return;
    void conn.call('phone.alerts.get', { deviceId: 'self' }).then((a) => setAlerts(a.subscribed && a.enabled), () => setAlerts(null));
  }, [conn, state]);
  const status = state === 'online' ? S.online : state === 'connecting' ? S.connecting : state === 'unpaired' ? S.notPaired : S.offline;
  return (
    <main className="screen screen-settings" data-testid="settings-screen">
      <Header back title={S.title} />
      <Section title={S.macs}>
        <ul className="list">
          <li className="row row-column" data-testid="settings-mac">
            <span className="row-main">
              <span className="row-title">{S.mac}</span>
              <span className="row-summary" data-testid="mac-status"><span className={`mac-dot ${state === 'online' ? 'mac-dot-on' : 'mac-dot-off'}`} aria-hidden /> {status}</span>
              <span className="row-meta"><span data-testid="mac-version">{host?.version ?? S.unknownValue}</span></span>
            </span>
            {/* IDX-922: the address and protocol number are for fixing a connection, not for every visit. */}
            <details className="fold" data-testid="mac-details">
              <summary>{PHONE_WEB.copy.settings.details}</summary>
              <dl className="facts">
                <dt>{S.address}</dt><dd data-testid="mac-address">{window.location.host}</dd>
                <dt>{S.protocol}</dt><dd data-testid="mac-protocol">{host ? String(host.protocol) : S.unknownValue}</dd>
              </dl>
            </details>
          </li>
        </ul>
        <p className="notice">{S.pairAnotherNote}</p>
      </Section>
      <Section title={S.thisPhone}>
        <ul className="list">
          <li><a className="row" href={hrefOf({ name: 'alerts' })} data-testid="settings-alerts"><span className="row-main"><span className="row-title">{S.alerts}</span></span><span className="row-value">{alerts === null ? S.unknownValue : alerts ? S.alertsOn : S.alertsOff}</span><Icon name="chevron" className="chev" /></a></li>
          {more ? <li><a className="row" href={hrefOf({ name: 'usage' })} data-testid="settings-usage"><span className="row-main"><span className="row-title">{PHONE_WEB.copy.tabs.usage}</span></span><Icon name="chevron" className="chev" /></a></li> : null}
          <li className="row row-column">
            <span className="row-title">{S.appearance}</span>
            <div className="segmented" role="radiogroup" aria-label={S.appearance}>
              {THEMES.map((t) => <button key={t} type="button" role="radio" aria-checked={theme === t} className="seg" tabIndex={theme === t ? 0 : -1} aria-pressed={theme === t} data-testid={`theme-${t}`} onClick={() => setTheme(t)} onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next = THEMES[(THEMES.indexOf(t) + step + THEMES.length) % THEMES.length]!;
                setTheme(next);
                queueMicrotask(() => document.querySelector<HTMLButtonElement>(`[data-testid="theme-${next}"]`)?.focus());
              }}>{PHONE_WEB.copy.themes[t]}</button>)}
            </div>
          </li>
        </ul>
        <p className="notice">{S.alertsFootnote}</p>
      </Section>
    </main>
  );
}
