import { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, useWindowDimensions, View } from 'react-native';
import { usageView, type Connection } from '@idx/phone-core';
import { PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { unpairMac } from '../cache';
import { APP_VERSION } from '../appInfo';
import { back, go, useApp } from '../store';
import { HAIRLINE, HIT, setThemeChoice, SPACE, TYPE, useTheme, useThemeChoice, type ThemeChoice } from '../theme';
import { Bar, Group, Screen, SectionTitle } from '../ui';
import { Icon, Row, Segmented, SwitchRow, T, type IconName } from '../kit';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { setSendStraightAway, useSendStraightAway } from '../chat/voice';
import { NightlySection } from '../nightly/NightlySection';

const S = PHONE_REMOTE.v2.settings;
const C = PHONE_REMOTE.copy;
const NS = PHONE_NATIVE.settings;
const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark'];

/**
 * This phone's Settings: the paired Mac, alerts, appearance, versions, and removing the Mac.
 * The same groups as the phone page, plus Remove (the page leaves that on the Mac).
 */
export function SettingsScreen({ conn, origin }: { conn: Connection; origin: string }) {
  const { c } = useTheme();
  const state = useApp((x) => x.conn);
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const compat = useApp((x) => x.compat);
  const theme = useThemeChoice();
  const voiceSend = useSendStraightAway();
  const look = useTheme().name;
  const [alerts, setAlerts] = useState<PhoneAlerts | null>(null);
  const [alertError, setAlertError] = useState(false);
  const alertGen = useRef(0);
  useEffect(() => {
    if (state !== 'online') return;
    let live = true;
    const seen = alertGen.current;
    void conn.call('phone.alerts.get', { deviceId: 'self' }).then(
      (a) => { if (live && alertGen.current === seen) setAlerts(a); },
      () => { if (live && alertGen.current === seen) setAlerts(null); },
    );
    return () => { live = false; };
  }, [conn, state]);
  const setAlert = (patch: { enabled?: boolean; kinds?: Partial<Record<PhoneAlertKind, boolean>> }) => {
    const id = ++alertGen.current;
    const previous = alerts;
    setAlertError(false);
    if (previous) setAlerts({ ...previous, enabled: patch.enabled ?? previous.enabled, kinds: { ...previous.kinds, ...patch.kinds } });
    void conn.call('phone.alerts.set', { deviceId: 'self', ...patch }).then(
      (a) => { if (id === alertGen.current) setAlerts(a); },
      () => { if (id === alertGen.current) { setAlerts(previous); setAlertError(true); } },
    );
  };
  const alertNote = alertError ? NS.alertsSaveFailed : alerts && !alerts.subscribed ? NS.alertsNotHereNote : alerts?.subscribed ? S.alertsFootnote : state === 'online' ? '' : NS.alertsOffline;
  const status = state === 'online' ? S.online : state === 'connecting' ? S.connecting : state === 'unpaired' ? S.notPaired : S.offline;
  const tone = state === 'online' ? 'ok' : state === 'connecting' ? 'wait' : 'bad';
  // The busiest window, as the one number on the Usage row ("81% · Weekly").
  const usage = useApp((x) => x.usage);
  const top = usageView(usage).flatMap((a) => a.windows).filter((w) => w.percent !== null).sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))[0];
  const glance = top ? `${top.percent}% · ${top.label}` : null;
  const remove = () => {
    Alert.alert(S.removeMac, C.revokeConfirm, [
      { text: C.keep, style: 'cancel' },
      { text: C.revoke, style: 'destructive', onPress: () => void unpairMac(origin) },
    ]);
  };
  return (
    <Screen testID="screen-settings">
      <Bar title={S.title} onBack={back} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: SPACE.xxl }}>
        <SectionTitle plain title={S.macs} />
        {/* IDX-1256 round 2: the Mac is one card: its name first, then whether it is reachable and which IDX it runs. */}
        <Group raised testID="settings-mac">
          <Row variant="setting" first testID="settings-mac-card" accessibilityLabel={`${host?.label ?? S.unknownValue}, ${status}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
              <View style={{ width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: c.muted }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Icon name="desktop" color={c.foreground} size={SPACE.xl} />
              </View>
              <View style={{ flex: 1, gap: SPACE.xs / 2 }}>
                <T style={[TYPE.headline, { color: c['foreground-strong'] }]} numberOfLines={1} testID="mac-name">{host?.label ?? S.unknownValue}</T>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                  <View style={{ width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, backgroundColor: tone === 'ok' ? c.ok : tone === 'bad' ? c.danger : c.attn }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <T style={[TYPE.subhead, { color: tone === 'bad' ? c['danger-text'] : c['muted-foreground'] }]} testID="mac-status">{status}</T>
                  <T style={[TYPE.subhead, { color: c['subtle-foreground'] }]} testID="mac-version">{`· ${compat?.hostVersion ?? (state === 'online' ? NS.loading : S.unknownValue)}`}</T>
                </View>
              </View>
            </View>
          </Row>
        </Group>
        <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]}>{NS.oneMac}</T>
        <SectionTitle plain title={S.appearance} />
        <Group raised>
          <Row variant="setting" first icon="theme" testID="settings-appearance">
            <Segmented value={theme} options={THEMES.map((name) => ({ id: name, label: NS.themes[name] }))} onChange={(v) => setThemeChoice(v)} testID="theme" />
          </Row>
        </Group>
        <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]} testID="appearance-note">
          {theme === 'system' ? NS.followsPhone(NS.themes[look]) : NS.stays(NS.themes[look])}
        </T>
        <SectionTitle plain title={S.alerts} />
        <View>
          <Group raised>
            {alerts?.subscribed ? (
              <SwitchRow first icon="bell" label={S.alerts} hint={S.alertsFootnote} value={alerts.enabled} onChange={(v) => setAlert({ enabled: v })} testID="alerts-enabled" />
            ) : (
              <Fact icon="bell" label={S.alerts} value={alerts === null ? (state === 'online' ? NS.loading : S.unknownValue) : NS.alertsNotHere} testID="settings-alerts" first />
            )}
            {alerts?.subscribed && alerts.enabled && alerts.kinds ? PHONE_REMOTE.push.kinds.map((k) => (
              <SwitchRow key={k} label={NS.kindShort[k]} value={!!alerts.kinds[k]} onChange={(v) => setAlert({ kinds: { [k]: v } })} testID={`alerts-kind-${k}`} />
            )) : null}
          </Group>
        </View>
        {alertNote ? <T style={[TYPE.footnote, foot, { color: alertError ? c['danger-text'] : c['muted-foreground'] }]} accessibilityRole={alertError ? 'alert' : undefined}>{alertNote}</T> : null}
        {/* IDX-1247: this iPhone only. Off (default): a voice note's text waits in the message box to be checked first. */}
        <SectionTitle plain title={VOICE_NOTES.copy.settings.title} />
        <Group raised>
          <SwitchRow first icon="mic" showHint label={VOICE_NOTES.copy.sendStraightAway} hint={VOICE_NOTES.copy.sendStraightAwayHint} value={voiceSend} onChange={setSendStraightAway} testID="voice-send" />
        </Group>
        <View style={{ marginTop: SPACE.xl }}>
          <Group raised>
            <Row variant="nav" first icon="chart" title={PHONE_USAGE.copy.title} accessory={glance ? <T style={[TYPE.body, TYPE.num, { color: c['muted-foreground'] }]}>{glance}</T> : undefined}
              onPress={() => go({ name: 'usage' })} testID="settings-usage" accessibilityLabel={glance ? `${PHONE_USAGE.copy.title}, ${glance}` : PHONE_USAGE.copy.title} />
          </Group>
        </View>
        <NightlySection />
        <SectionTitle plain title={NS.about} />
        <Group raised>
          <Fact icon="info" label={S.appVersion} value={APP_VERSION} testID="app-version" first />
          <Fact icon="link" label={NS.address} value={hostAddress(host?.origin)} testID="mac-address" small />
        </Group>
        <View style={{ marginTop: SPACE.xl }}>
          <Group raised>
            <PressRemove label={NS.removeRow} onPress={remove} />
          </Group>
        </View>
      </ScrollView>
    </Screen>
  );
}

const STACK_SCALE = 1.3;
const foot = { marginHorizontal: SPACE.lg, marginTop: SPACE.sm };

/** Label and value side by side; under each other once large text would squeeze them (the value then reads in full). */
function Fact({ label, value, testID, first, small, tone, icon }: { label: string; value: string; testID: string; first?: boolean; small?: boolean; tone?: 'ok' | 'wait' | 'bad'; icon?: IconName }) {
  const { c } = useTheme();
  const stack = useWindowDimensions().fontScale > STACK_SCALE;
  const dot = tone === 'ok' ? c.ok : tone === 'bad' ? c.danger : tone === 'wait' ? c.attn : null;
  return (
    <Row variant="setting" testID={testID} first={first} {...(icon ? { icon } : {})}>
      <View style={{ flexDirection: stack ? 'column' : 'row', alignItems: stack ? 'flex-start' : 'center', gap: stack ? SPACE.xs / 2 : SPACE.md }}>
        <T style={[TYPE.body, { color: c['foreground-strong'] }]}>{label}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, flex: stack ? undefined : 1, justifyContent: stack ? 'flex-start' : 'flex-end' }}>
          {dot ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /> : null}
          <T style={[small ? TYPE.footnote : TYPE.body, { color: tone === 'bad' ? c['danger-text'] : c['muted-foreground'], flexShrink: 1, textAlign: stack ? 'left' : 'right' }]} selectable>{value}</T>
        </View>
      </View>
    </Row>
  );
}

/** The host is the address. The scheme is noise on a phone row. */
function hostAddress(origin: string | undefined): string {
  if (!origin) return S.unknownValue;
  try { return new URL(origin).host; } catch { return origin; }
}

/** Remove sits in its own group as red text, the way iOS Settings ends a destructive action. One confirm still follows. */
function PressRemove({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Row variant="setting" first accessibilityLabel={label} accessibilityHint="Asks you to confirm before this phone forgets the Mac." onPress={onPress} testID="unpair">
      <T style={[TYPE.body, { color: c['danger-text'] }]}>{label}</T>
    </Row>
  );
}
