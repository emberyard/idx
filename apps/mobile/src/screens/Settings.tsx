import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { forgetHost } from '../hosts';
import { APP_VERSION } from '../appInfo';
import { back, resetData, useApp } from '../store';
import { setThemeChoice, useThemeChoice, type ThemeChoice } from '../theme';
import { HAIRLINE, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, Group, Screen, SectionTitle, T } from '../ui';

const S = PHONE_REMOTE.v2.settings;
const C = PHONE_REMOTE.copy;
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
  const [alerts, setAlerts] = useState<boolean | null>(null);
  useEffect(() => {
    if (state !== 'online') return;
    let live = true;
    void conn.call('phone.alerts.get', { deviceId: 'self' }).then(
      (a) => { if (live) setAlerts(a.subscribed && a.enabled); },
      () => { if (live) setAlerts(null); },
    );
    return () => { live = false; };
  }, [conn, state]);
  const status = state === 'online' ? S.online : state === 'connecting' ? S.connecting : S.offline;
  const remove = () => {
    Alert.alert(S.removeMac, C.revokeConfirm, [
      { text: C.keep, style: 'cancel' },
      { text: C.revoke, style: 'destructive', onPress: () => void forgetHost(origin).then((hosts) => { resetData(); useApp.setState({ hosts, conn: 'connecting' }); }) },
    ]);
  };
  return (
    <Screen testID="screen-settings" edges={['top', 'left', 'right']}>
      <Bar title={S.title} onBack={back} />
      <SectionTitle title={S.macs} />
      <Group testID="settings-mac">
        <Fact label={S.mac} value={host?.label ?? S.unknownValue} testID="mac-name" first />
        <Fact label={S.status} value={status} testID="mac-status" />
        <Fact label={S.address} value={host?.origin ?? S.unknownValue} testID="mac-address" />
        <Fact label={S.version} value={compat?.hostVersion ?? S.unknownValue} testID="mac-version" />
        <Fact label={S.protocol} value={compat ? String(compat.protocol.current) : S.unknownValue} testID="mac-protocol" />
      </Group>
      <T style={[TYPE.footnote, { color: c['subtle-foreground'], marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm }]}>{S.pairAnotherNote}</T>
      <SectionTitle title={S.thisPhone} />
      <Group>
        <Fact label={S.alerts} value={alerts === null ? S.unknownValue : alerts ? S.alertsOn : S.alertsOff} testID="settings-alerts" first />
        <View style={{ padding: SPACE.lg, gap: SPACE.sm }} testID="settings-appearance">
          <T style={[TYPE.body, { color: c['foreground-strong'] }]}>{S.appearance}</T>
          <View accessibilityRole="radiogroup" style={{ gap: SPACE.xs }}>
            {THEMES.map((t) => (
              <Btn key={t} kind={theme === t ? 'tinted' : 'secondary'} label={S.themes[t]} onPress={() => setThemeChoice(t)} testID={`theme-${t}`} accessibilityLabel={S.themes[t]} />
            ))}
          </View>
        </View>
      </Group>
      <T style={[TYPE.footnote, { color: c['subtle-foreground'], marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm }]}>{S.alertsFootnote}</T>
      <SectionTitle title={S.about} />
      <Group>
        <Fact label={S.appVersion} value={APP_VERSION} testID="app-version" first />
      </Group>
      <View style={{ padding: SPACE.lg }}>
        <Btn kind="danger" label={S.removeMac} onPress={remove} testID="unpair" />
      </View>
    </Screen>
  );
}

function Fact({ label, value, testID, first }: { label: string; value: string; testID: string; first?: boolean }) {
  const { c } = useTheme();
  return (
    <View testID={testID} style={{ paddingVertical: SPACE.md, paddingHorizontal: SPACE.lg, gap: SPACE.xs / 2, borderTopWidth: first ? 0 : HAIRLINE, borderTopColor: c.separator }}>
      <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{label}</T>
      <T style={[TYPE.body, { color: c['foreground-strong'] }]}>{value}</T>
    </View>
  );
}
