import { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, useWindowDimensions, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { unpairMac } from '../cache';
import { APP_VERSION } from '../appInfo';
import { back, go, useApp } from '../store';
import { HAIRLINE, HIT, setThemeChoice, SPACE, TYPE, useTheme, useThemeChoice, type ThemeChoice } from '../theme';
import { Bar, Group, Screen, SectionTitle } from '../ui';
import { Row, SwitchRow, T } from '../kit';
import { loadUseAnywhere, setUseAnywhere, useAnywhereCached } from '../link/flag';
import { clampLockMinutes, LOCK_DEFAULT_MIN } from '../link/lock';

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
  const look = useTheme().name;
  const [anywhere, setAnywhere] = useState(useAnywhereCached());
  const [lockMin, setLockMin] = useState(LOCK_DEFAULT_MIN);
  const [alerts, setAlerts] = useState<PhoneAlerts | null>(null);
  const [alertError, setAlertError] = useState(false);
  const alertGen = useRef(0);
  useEffect(() => { void loadUseAnywhere().then(setAnywhere); }, []);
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
        <Group testID="settings-mac">
          <Fact label={S.mac} value={host?.label ?? S.unknownValue} testID="mac-name" first />
          <Fact label={S.status} value={status} testID="mac-status" tone={tone} />
          <Fact label={S.version} value={compat?.hostVersion ?? (state === 'online' ? NS.loading : S.unknownValue)} testID="mac-version" />
        </Group>
        <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]}>{NS.oneMac}</T>
        <SectionTitle plain title={S.appearance} />
        <Group testID="settings-appearance">
          {THEMES.map((name, i) => (
            <Row key={name} variant="selectable" role="radio" first={i === 0} selected={theme === name} title={NS.themes[name]} accessibilityLabel={NS.themes[name]}
              accessibilityHint={name === 'system' ? 'Follows this iPhone.' : 'Pins this look on this iPhone.'} onPress={() => setThemeChoice(name)} testID={`theme-${name}`} />
          ))}
        </Group>
        <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]} testID="appearance-note">
          {theme === 'system' ? NS.followsPhone(NS.themes[look]) : NS.stays(NS.themes[look])}
        </T>
        <View style={{ marginTop: SPACE.lg }}>
          <Group>
            {alerts?.subscribed ? (
              <SwitchRow first label={S.alerts} hint={S.alertsFootnote} value={alerts.enabled} onChange={(v) => setAlert({ enabled: v })} testID="alerts-enabled" />
            ) : (
              <Fact label={S.alerts} value={alerts === null ? (state === 'online' ? NS.loading : S.unknownValue) : NS.alertsNotHere} testID="settings-alerts" first />
            )}
            {alerts?.subscribed && alerts.enabled && alerts.kinds ? PHONE_REMOTE.push.kinds.map((k) => (
              <SwitchRow key={k} label={NS.kindShort[k]} value={!!alerts.kinds[k]} onChange={(v) => setAlert({ kinds: { [k]: v } })} testID={`alerts-kind-${k}`} />
            )) : null}
          </Group>
        </View>
        {alertNote ? <T style={[TYPE.footnote, foot, { color: alertError ? c['danger-text'] : c['muted-foreground'] }]} accessibilityRole={alertError ? 'alert' : undefined}>{alertNote}</T> : null}
        <SectionTitle plain title="Use anywhere" />
        <Group testID="settings-use-anywhere">
          <SwitchRow first label="Use anywhere" value={anywhere} onChange={(v) => { setAnywhere(v); void setUseAnywhere(v); }} testID="use-anywhere" />
          {anywhere ? (
            <Row variant="setting" title="App lock" detail={`${clampLockMinutes(lockMin)} min`} onPress={() => setLockMin((n) => (n >= 30 ? 1 : n >= 15 ? 30 : n >= 5 ? 15 : 5))} testID="app-lock-minutes" accessibilityLabel="App lock" />
          ) : null}
          {anywhere && host?.relay ? (
            <Row variant="setting" title="Approve a guest" onPress={() => go({ name: 'guest', url: '' })} testID="approve-guest" accessibilityLabel="Approve a guest" />
          ) : null}
        </Group>
        <SectionTitle plain title={PHONE_USAGE.copy.title} />
        <Group>
          <Row variant="setting" first title={PHONE_USAGE.copy.title} onPress={() => go({ name: 'usage' })} testID="settings-usage" accessibilityLabel={PHONE_USAGE.copy.title} />
        </Group>
        <SectionTitle plain title={NS.about} />
        <Group>
          <Fact label={S.appVersion} value={APP_VERSION} testID="app-version" first />
          <Fact label={NS.address} value={hostAddress(host?.origin)} testID="mac-address" small />
        </Group>
        <View style={{ marginTop: SPACE.xl }}>
          <Group>
            <PressRemove label={NS.removeRow} onPress={remove} />
          </Group>
        </View>
      </ScrollView>
    </Screen>
  );
}

const STACK_SCALE = 1.3;
const foot = { marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm };

/** Label and value side by side; under each other once large text would squeeze them (the value then reads in full). */
function Fact({ label, value, testID, first, small, tone }: { label: string; value: string; testID: string; first?: boolean; small?: boolean; tone?: 'ok' | 'wait' | 'bad' }) {
  const { c } = useTheme();
  const stack = useWindowDimensions().fontScale > STACK_SCALE;
  const dot = tone === 'ok' ? c.ok : tone === 'bad' ? c.danger : tone === 'wait' ? c.attn : null;
  return (
    <Row variant="setting" testID={testID} first={first}>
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
