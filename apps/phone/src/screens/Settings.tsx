import { useEffect, useState } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { hrefOf, useConn } from '../app';
import { usePhone } from '../store';
import { Header, Section } from '../parts/ui';
import { Icon } from '../parts/icons';
import { setTheme, useV2, type ThemeChoice } from '../v2';
import { Button, Input, Disclosure, RowItem, RowLink, RowMain, RowMeta, RowSummaryText, RowTitle, RowValue, Segmented, Switch } from '../kit';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { readSendStraightAway, writeSendStraightAway } from '../parts/VoiceNote';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { webRandom } from '@idx/phone-relay/phone';
import { pairWithRelayLink, readRelay, writeRelay } from '../relay';

const S = PHONE_REMOTE.v2.settings;
const R = PHONE_RELAY.copy.web;
const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark'];

/**
 * IDX-746 P7 (lab screen 9): the Mac this phone is paired with and what it reports (version, protocol, whether it answers now), this
 * phone's alerts and its appearance (System default follows the phone). Reads only; pairing and removing a phone stay on the Mac.
 */
/** IDX-1685: pair this browser through the encrypted relay (used only when the page's own address does not answer). */
function RelaySection() {
  const [linked, setLinked] = useState(() => readRelay() !== null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usable = webRandom() !== null;
  const pair = async () => {
    setBusy(true);
    setMsg(R.working);
    const r = await pairWithRelayLink(text);
    setBusy(false);
    setMsg(r === 'ok' ? R.done : r === 'badLink' ? R.badLink : r === 'noRandom' ? R.noRandom : R.failed);
    if (r === 'ok') { setLinked(true); setText(''); }
  };
  return (
    <Section title={R.title}>
      <ul className="list">
        <RowItem variant="setting" data-testid="settings-relay">
          <RowMain>
            <RowTitle>{linked ? R.linked : R.title}</RowTitle>
            <RowSummaryText>{usable ? R.help : R.noRandom}</RowSummaryText>
          </RowMain>
          {linked
            ? <Button variant="quiet" data-testid="relay-remove" onClick={() => { writeRelay(null); setLinked(false); setMsg(null); }}>{R.remove}</Button>
            : usable
              ? (
                <>
                  <Input value={text} placeholder={R.placeholder} aria-label={R.title} data-testid="relay-link" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
                  <Button variant="primary" data-testid="relay-pair" disabled={busy || text.trim() === ''} onClick={() => void pair()}>{R.pair}</Button>
                </>
              ) : null}
          {msg ? <RowMeta wrap data-testid="relay-msg">{msg}</RowMeta> : null}
        </RowItem>
      </ul>
    </Section>
  );
}

export function SettingsScreen() {
  const conn = useConn();
  const state = usePhone((s) => s.conn);
  const host = useV2((s) => s.host);
  const theme = useV2((s) => s.theme);
  const more = useV2((s) => s.on || !s.checked);
  const [alerts, setAlerts] = useState<boolean | null>(null);
  const [voiceSend, setVoiceSend] = useState(readSendStraightAway);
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
          <RowItem variant="setting" data-testid="settings-mac">
            <RowMain>
              <RowTitle>{S.mac}</RowTitle>
              <RowSummaryText data-testid="mac-status"><span className={`mac-dot ${state === 'online' ? 'mac-dot-on' : 'mac-dot-off'}`} aria-hidden /> {status}</RowSummaryText>
            </RowMain>
            <Disclosure retain className="fold" data-testid="mac-details" summary={S.about}>
              <dl className="facts">
                <dt>{S.version}</dt><dd data-testid="mac-version">{host?.version ?? S.unknownValue}</dd>
                <dt>{S.address}</dt><dd data-testid="mac-address">{window.location.host}</dd>
                <dt>{S.protocol}</dt><dd data-testid="mac-protocol">{host ? String(host.protocol) : S.unknownValue}</dd>
              </dl>
            </Disclosure>
          </RowItem>
        </ul>
      </Section>
      <Section title={S.thisPhone}>
        <ul className="list">
          <li><RowLink href={hrefOf({ name: 'alerts' })} data-testid="settings-alerts"><RowMain><RowTitle>{S.alerts}</RowTitle></RowMain><RowValue>{alerts === null ? S.unknownValue : alerts ? S.alertsOn : S.alertsOff}</RowValue><Icon name="chevron" className="chev" /></RowLink></li>
          {more ? <li><RowLink href={hrefOf({ name: 'usage' })} data-testid="settings-usage"><RowMain><RowTitle>{PHONE_WEB.copy.tabs.usage}</RowTitle></RowMain><Icon name="chevron" className="chev" /></RowLink></li> : null}
          <RowItem variant="setting">
            <RowTitle>{S.appearance}</RowTitle>
            <Segmented value={theme} label={S.appearance} options={THEMES.map((t) => ({ id: t, label: PHONE_WEB.copy.themes[t] }))} testId={(t) => `theme-${t}`} onChange={setTheme} />
          </RowItem>
          {/* IDX-1247: per phone. Off (default): a voice note's text waits in the message box to be checked first. */}
          <li data-testid="settings-voice-send">
            <Switch label={<>{VOICE_NOTES.copy.sendStraightAway}<RowMeta wrap>{VOICE_NOTES.copy.sendStraightAwayHint}</RowMeta></>} checked={voiceSend} data-testid="voice-send-switch" onChange={(on) => { writeSendStraightAway(on); setVoiceSend(on); }} />
          </li>
        </ul>
      </Section>
      <RelaySection />
    </main>
  );
}
