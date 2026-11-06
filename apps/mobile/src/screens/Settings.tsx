import { useEffect, useState } from 'react';
import { Alert, ScrollView, useWindowDimensions, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { unpairMac } from '../cache';
import { APP_VERSION } from '../appInfo';
import { back, useApp } from '../store';
import { setThemeChoice, useThemeChoice, type ThemeChoice } from '../theme';
import { HAIRLINE, HIT, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, Group, Screen, SectionTitle, Segmented, SwitchRow, T } from '../ui';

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
  const [alerts, setAlerts] = useState<PhoneAlerts | null>(null);
  const [alertBusy, setAlertBusy] = useState(false);
  useEffect(() => {
    if (state !== 'online') return;
    let live = true;
    void conn.call('phone.alerts.get', { deviceId: 'self' }).then(
      (a) => { if (live) setAlerts(a); },
      () => { if (live) setAlerts(null); },
    );
    return () => { live = false; };
  }, [conn, state]);
  const setAlert = (patch: { enabled?: boolean; kinds?: Partial<Record<PhoneAlertKind, boolean>> }) => {
    setAlertBusy(true);
    void conn.call('phone.alerts.set', { deviceId: 'self', ...patch }).then(
      (a) => setAlerts(a),
      () => undefined,
    ).finally(() => setAlertBusy(false));
  };
  const status = state === 'online' ? S.online : state === 'connecting' ? S.connecting : state === 'unpaired' ? S.notPaired : S.offline;
  const remove = () => {
    Alert.alert(S.removeMac, C.revokeConfirm, [
      { text: C.keep, style: 'cancel' },
      { text: C.revoke, style: 'destructive', onPress: () => void unpairMac(origin) },
    ]);
  };
  return (
    <Screen testID="screen-settings" edges={['top', 'left', 'right']}>
      <Bar title={S.title} onBack={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: SPACE.xxl }}>
        <SectionTitle title={S.macs} />
        <Group testID="settings-mac">
          <Fact label={S.mac} value={host?.label ?? S.unknownValue} testID="mac-name" first />
          <Fact label={S.status} value={status} testID="mac-status" />
          <Fact label={S.version} value={compat?.hostVersion ?? S.unknownValue} testID="mac-version" />
        </Group>
        <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]}>{S.pairAnotherNote}</T>
        <SectionTitle title={S.thisPhone} />
        <Group>
          <Fact label={S.alerts} value={alerts === null ? S.unknownValue : !alerts.subscribed ? NS.alertsNotHere : alerts.enabled ? S.alertsOn : S.alertsOff} testID="settings-alerts" first />
          {alerts?.subscribed ? (
            <SwitchRow label={PHONE_REMOTE.push.copy.enabled} value={alerts.enabled} disabled={alertBusy} onChange={(v) => setAlert({ enabled: v })} testID="alerts-enabled" />
          ) : null}
          {alerts?.subscribed && alerts.kinds ? PHONE_REMOTE.push.kinds.map((k) => (
            <SwitchRow key={k} label={NS.kindShort[k]} value={!!alerts.kinds[k]} disabled={alertBusy || !alerts.enabled} onChange={(v) => setAlert({ kinds: { [k]: v } })} testID={`alerts-kind-${k}`} />
          )) : null}
          <View style={{ padding: SPACE.lg, gap: SPACE.sm, borderTopWidth: HAIRLINE, borderTopColor: c.separator }} testID="settings-appearance">
            <T style={[TYPE.body, { color: c['foreground-strong'] }]}>{S.appearance}</T>
            <Segmented value={theme} options={THEMES.map((t) => ({ id: t, label: NS.themes[t] }))} onChange={setThemeChoice} testID="theme" />
          </View>
        </Group>
        <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]}>
          {alerts && !alerts.subscribed ? NS.alertsNotHereNote : theme === 'system' ? NS.followsPhone(NS.themes[look]) : S.alertsFootnote}
        </T>
        <SectionTitle title={NS.about} />
        <Group>
          <Fact label={S.appVersion} value={APP_VERSION} testID="app-version" first />
          <Fact label={NS.address} value={host?.origin ?? S.unknownValue} testID="mac-address" small />
        </Group>
        <View style={{ padding: SPACE.lg }}>
          <Btn big kind="danger" label={S.removeMac} onPress={remove} testID="unpair" />
        </View>
      </ScrollView>
    </Screen>
  );
}

const STACK_SCALE = 1.3;
const foot = { marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm };

/** Label and value side by side; under each other once large text would squeeze them (the value then reads in full). */
function Fact({ label, value, testID, first, small }: { label: string; value: string; testID: string; first?: boolean; small?: boolean }) {
  const { c } = useTheme();
  const stack = useWindowDimensions().fontScale > STACK_SCALE;
  return (
    <View testID={testID} style={{ flexDirection: stack ? 'column' : 'row', alignItems: stack ? 'flex-start' : 'center', minHeight: HIT, paddingVertical: SPACE.md, paddingHorizontal: SPACE.lg, gap: stack ? SPACE.xs / 2 : SPACE.md, borderTopWidth: first ? 0 : HAIRLINE, borderTopColor: c.separator }}>
      <T style={[TYPE.body, { color: c['foreground-strong'] }]}>{label}</T>
      <T style={[small ? TYPE.footnote : TYPE.body, stack ? null : { flex: 1, textAlign: 'right' }, { color: c['muted-foreground'] }]} numberOfLines={stack ? undefined : 2} selectable>{value}</T>
    </View>
  );
}
