import { useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { WAY_COPY } from '@idx/phone-core';
import { PHONE_GRID } from '@idx/tokens';
import { unpairMac } from '../cache';
import { APP_VERSION } from '../appInfo';
import { back, useApp } from '../store';
import { loadUsage } from '../net';
import { LimitSections } from './Usage';
import { PageBack, PageTitle, SettingsGroup, SettingsHead } from '../PageHead';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { HAIRLINE, HIT, setThemeChoice, SPACE, TYPE, useTheme, useThemeChoice, type ThemeChoice } from '../theme';
import { ConnectionLine, Screen } from '../ui';
import { Press, Segmented, SwitchRow, T } from '../kit';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { setSendStraightAway, useSendStraightAway } from '../chat/voice';
import { NightlySection } from '../nightly/NightlySection';
import { useProbe } from '../probe';
import { hasAwayAddress } from '../hosts';

const S = PHONE_REMOTE.v2.settings;
const C = PHONE_REMOTE.copy;
const NS = PHONE_NATIVE.settings;
const SS = PHONE_V2.copy.settingsSections;
const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark'];

/**
 * This phone's Settings: every account's limits, the paired Mac (and removing it), alerts when this phone gets them, voice, look and versions.
 */
export function SettingsScreen({ conn, origin }: { conn: Connection; origin: string }) {
  const viewport = useProbe('viewport', 'settings-list', 'settings');
  const { c } = useTheme();
  const state = useApp((x) => x.conn);
  const way = useApp((x) => x.way);
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const compat = useApp((x) => x.compat);
  const theme = useThemeChoice();
  const voiceSend = useSendStraightAway();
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
  // Connected, it says by which way; else what stands between.
  const status = state === 'online' ? (way ? WAY_COPY.line('online', way) : S.online) : state === 'connecting' ? S.connecting : state === 'unpaired' ? S.notPaired : S.offline;
  const tone = state === 'online' ? 'ok' : state === 'connecting' ? 'wait' : 'bad';
  const large = useWindowDimensions().fontScale > STACK_SCALE;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await loadUsage(conn);
    setRefreshing(false);
  };
  const remove = () => {
    Alert.alert(S.removeMac, NS.forgetConfirm, [
      { text: C.keep, style: 'cancel' },
      { text: C.revoke, style: 'destructive', onPress: () => void unpairMac(origin, conn) },
    ]);
  };
  const macVersion = compat?.hostVersion ?? (state === 'online' ? NS.loading : S.unknownValue);
  const dot = tone === 'ok' ? c.ok : tone === 'bad' ? c.danger : c.attn;
  return (
    <Screen testID="screen-settings" edges={['top', 'left', 'right']}>
      <PageBack label={PHONE_REMOTE.app.back} onPress={back} />
      <ConnectionLine />
      <ScrollView ref={viewport} style={{ flex: 1 }} testID="settings-list" contentContainerStyle={{ paddingBottom: SPACE.xxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} />}>
        <PageTitle title={PHONE_REMOTE.v2.settings.title} />
        <LimitSections />
        {/* Alerts that are set up (a browser phone's, or a later app's); without them there is nothing to switch. */}
        {alerts?.subscribed ? (
          <>
            <SettingsHead title={SS.notifications} />
            <SettingsGroup>
              <SwitchRow first label={S.alerts} hint={S.alertsFootnote} value={alerts.enabled} onChange={(v) => setAlert({ enabled: v })} testID="alerts-enabled" />
            </SettingsGroup>
            {alerts.enabled && alerts.kinds ? (
              <SettingsGroup gap>
                {PHONE_REMOTE.push.kinds.map((k, i) => (
                  <SwitchRow key={k} first={i === 0} label={NS.kindShort[k]} value={!!alerts.kinds[k]} onChange={(v) => setAlert({ kinds: { [k]: v } })} testID={`alerts-kind-${k}`} />
                ))}
              </SettingsGroup>
            ) : null}
            {alertError ? <T style={[TYPE.meta, st.foot, { color: c['danger-text'] }]} accessibilityRole="alert">{NS.alertsSaveFailed}</T> : null}
          </>
        ) : null}
        {/* This iPhone only. Off (default): a voice note's text waits in the message box to be checked first. */}
        <SettingsHead title={VOICE_NOTES.copy.settings.title} />
        <SettingsGroup>
          <SwitchRow first label={VOICE_NOTES.copy.sendStraightAway} hint={VOICE_NOTES.copy.sendStraightAwayHint} value={voiceSend} onChange={setSendStraightAway} testID="voice-send" />
        </SettingsGroup>
        <T style={[TYPE.meta, st.foot, { color: c['ink-3'] }]}>{VOICE_NOTES.copy.sendStraightAwayHint}</T>
        <View testID="settings-appearance">
          <SettingsHead title={S.appearance} />
          <View style={st.inset}>
            <Segmented value={theme} options={THEMES.map((name) => ({ id: name, label: NS.themes[name] }))} onChange={(v) => setThemeChoice(v)} testID="theme" />
          </View>
        </View>
        {/* The Mac: its name and whether it is reachable, where it is, and the one way to let it go. */}
        <View testID="settings-mac">
          <SettingsHead title={SS.mac} />
          <SettingsGroup>
            <View style={[st.row, large ? st.stack : null]} testID="settings-mac-card" accessible accessibilityLabel={`${host?.label ?? S.unknownValue}, ${status}`}>
              <T style={[TYPE.rowTitle, large ? null : st.grow, { color: c['foreground-strong'] }]} numberOfLines={2} testID="mac-name">{host?.label.replace(/:\d+$/, '') ?? S.unknownValue}</T>
              <View style={st.status}>
                <View style={[st.led, { backgroundColor: dot }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <T style={[TYPE.secondary, st.shrink, { color: tone === 'bad' ? c['danger-text'] : c['ink-2'] }]} testID="mac-status">{status}</T>
              </View>
            </View>
            <Fact label={NS.address} value={hostAddress(host?.origin)} testID="mac-address" />
            <Press onPress={remove} testID="unpair" label={NS.removeRow} hint={NS.forgetHint} hitSlop={0} style={[st.row, st.line, { borderTopColor: c.separator }]}>
              <T style={[TYPE.rowTitle, st.grow, { color: c['danger-text'] }]}>{NS.removeRow}</T>
            </Press>
          </SettingsGroup>
          {/* Away with an address that works from anywhere: the two usual causes, where a tap on the Mac's line leads. */}
          <T style={[TYPE.meta, st.foot, { color: c['ink-3'] }]}>{state === 'offline' && host && hasAwayAddress(host) ? `${PHONE_NATIVE.mac.awayUnreachable} ${NS.oneMac}` : NS.oneMac}</T>
        </View>
        <NightlySection />
        <SettingsHead title={NS.about} />
        <SettingsGroup>
          <Fact label={NS.version} value={macVersion === APP_VERSION ? NS.versionBoth(APP_VERSION) : NS.versionEach(APP_VERSION, macVersion)} testID="app-version" valueTestID="mac-version" first />
        </SettingsGroup>
      </ScrollView>
    </Screen>
  );
}

const STACK_SCALE = 1.3;

/** Label and value side by side; under each other once large text would squeeze them (the value then reads in full). */
function Fact({ label, value, testID, valueTestID, first }: { label: string; value: string; testID: string; valueTestID?: string; first?: boolean }) {
  const { c } = useTheme();
  // IDX-1354: a one-word value (an address) that would wrap next to its label goes under it instead, so it is never broken mid-word
  // ("studio.tail1234.ts.net:742" / "1" at the larger text size on the iPhone SE).
  const [wraps, setWraps] = useState(false);
  useEffect(() => { setWraps(false); }, [value]);
  const oneWord = !/\s/.test(value);
  const stack = useWindowDimensions().fontScale > STACK_SCALE || (oneWord && wraps);
  return (
    <View style={[st.row, stack ? st.stack : null, first ? null : st.line, { borderTopColor: c.separator }]} testID={testID}>
      <T style={[TYPE.rowTitle, stack ? null : st.grow, { color: c['foreground-strong'] }]}>{label}</T>
      <T style={[TYPE.secondary, st.shrink, { color: c['ink-2'], textAlign: stack ? 'left' : 'right' }]} selectable testID={valueTestID}
        onTextLayout={oneWord && !stack ? (e) => { if (e.nativeEvent.lines.length > 1) setWraps(true); } : undefined}>{value}</T>
    </View>
  );
}

/** The host is the address. The scheme is noise on a phone row. */
function hostAddress(origin: string | undefined): string {
  if (!origin) return S.unknownValue;
  try { return new URL(origin).host; } catch { return origin; }
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT + SPACE.xs, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge },
  stack: { flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', gap: SPACE.xs / 2, paddingVertical: SPACE.sm },
  line: { borderTopWidth: HAIRLINE },
  inset: { marginHorizontal: PHONE_GRID.edge },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2, flexShrink: 1 },
  led: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  foot: { paddingHorizontal: PHONE_GRID.text, paddingTop: SPACE.sm - SPACE.xs / 2 },
});
