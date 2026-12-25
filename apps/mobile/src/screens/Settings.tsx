import { useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind, PhoneAlerts } from '@idx/protocol/schemas';
import { unpairMac } from '../cache';
import { APP_VERSION } from '../appInfo';
import { useApp } from '../store';
import { loadUsage } from '../net';
import { LimitSections } from './Usage';
import { TabBar } from '../TabBar';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { setThemeChoice, SPACE, TYPE, useTheme, useThemeChoice, type ThemeChoice } from '../theme';
import { ConnectionLine, Screen } from '../ui';
import { Grouped, Row, Section, Segmented, SwitchRow, T, type IconName } from '../kit';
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
  const tab = useApp((x) => (x.history?.length ?? 0) <= 1);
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
  const status = state === 'online' ? S.online : state === 'connecting' ? S.connecting : state === 'unpaired' ? S.notPaired : S.offline;
  const tone = state === 'online' ? 'ok' : state === 'connecting' ? 'wait' : 'bad';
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
  return (
    <Screen testID="screen-settings" edges={['left', 'right']}>
      <ConnectionLine />
      <ScrollView ref={viewport} style={{ flex: 1 }} testID="settings-list" contentContainerStyle={{ paddingBottom: SPACE.xxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} />}>
        <LimitSections />
        {/* The Mac: its name, whether it is reachable and which IDX it runs; then where it is and the one way to let it go. */}
        <Section grouped title={SS.mac} testID="settings-mac"
          // Away with an address that works from anywhere: the two usual causes, where a tap on the Mac's line leads.
          footer={state === 'offline' && host && hasAwayAddress(host) ? `${PHONE_NATIVE.mac.awayUnreachable} ${NS.oneMac}` : NS.oneMac}>
          <Row variant="setting" first icon="desktop" testID="settings-mac-card" accessibilityLabel={`${host?.label ?? S.unknownValue}, ${status}`}>
            <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]} numberOfLines={1} testID="mac-name">{host?.label ?? S.unknownValue}</T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
              <View style={{ width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, backgroundColor: tone === 'ok' ? c.ok : tone === 'bad' ? c.danger : c.attn }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <T style={[TYPE.secondary, { color: tone === 'bad' ? c['danger-text'] : c['ink-2'] }]} testID="mac-status">{status}</T>
              <T style={[TYPE.secondary, { color: c['ink-3'] }]} testID="mac-version">{`\u00b7 ${compat?.hostVersion ?? (state === 'online' ? NS.loading : S.unknownValue)}`}</T>
            </View>
          </Row>
          <Fact icon="link" label={NS.address} value={hostAddress(host?.origin)} testID="mac-address" />
          <PressRemove label={NS.removeRow} onPress={remove} />
        </Section>
        {/* Alerts that are set up (a browser phone's, or a later app's); without them there is nothing to switch. */}
        {alerts?.subscribed ? (
          <Section title={SS.notifications}>
            <Grouped>
              <SwitchRow first icon="bell" label={S.alerts} hint={S.alertsFootnote} value={alerts.enabled} onChange={(v) => setAlert({ enabled: v })} testID="alerts-enabled" />
              {alerts.enabled && alerts.kinds ? PHONE_REMOTE.push.kinds.map((k) => (
                <SwitchRow key={k} label={NS.kindShort[k]} value={!!alerts.kinds[k]} onChange={(v) => setAlert({ kinds: { [k]: v } })} testID={`alerts-kind-${k}`} />
              )) : null}
            </Grouped>
            <T style={[TYPE.meta, foot, { color: alertError ? c['danger-text'] : c['ink-3'] }]} accessibilityRole={alertError ? 'alert' : undefined}>{alertError ? NS.alertsSaveFailed : S.alertsFootnote}</T>
          </Section>
        ) : null}
        {/* This iPhone only. Off (default): a voice note's text waits in the message box to be checked first. */}
        <Section grouped title={VOICE_NOTES.copy.settings.title}>
          <SwitchRow icon="mic" showHint label={VOICE_NOTES.copy.sendStraightAway} hint={VOICE_NOTES.copy.sendStraightAwayHint} value={voiceSend} onChange={setSendStraightAway} testID="voice-send" />
        </Section>
        <Section title={S.appearance} testID="settings-appearance">
          <Grouped>
            <Row variant="setting" first icon="theme" testID="settings-appearance-row">
              <Segmented value={theme} options={THEMES.map((name) => ({ id: name, label: NS.themes[name] }))} onChange={(v) => setThemeChoice(v)} testID="theme" />
            </Row>
          </Grouped>
          <T style={[TYPE.meta, foot, { color: c['ink-3'] }]} testID="appearance-note">
            {theme === 'system' ? NS.followsPhone(NS.themes[look]) : NS.stays(NS.themes[look])}
          </T>
        </Section>
        <NightlySection />
        <Section grouped title={NS.about}>
          <Fact icon="info" label={S.appVersion} value={APP_VERSION} testID="app-version" first />
        </Section>
      </ScrollView>
      {tab ? <TabBar on="settings" /> : null}
    </Screen>
  );
}

const STACK_SCALE = 1.3;
const foot = { marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm };

/** Label and value side by side; under each other once large text would squeeze them (the value then reads in full). */
function Fact({ label, value, testID, first, small, tone, icon }: { label: string; value: string; testID: string; first?: boolean; small?: boolean; tone?: 'ok' | 'wait' | 'bad'; icon?: IconName }) {
  const { c } = useTheme();
  // IDX-1354: a one-word value (an address) that would wrap next to its label goes under it instead, so it is never broken mid-word
  // ("studio.tail1234.ts.net:742" / "1" at the larger text size on the iPhone SE).
  const [wraps, setWraps] = useState(false);
  useEffect(() => { setWraps(false); }, [value]);
  const oneWord = !/\s/.test(value);
  const stack = useWindowDimensions().fontScale > STACK_SCALE || (oneWord && wraps);
  const dot = tone === 'ok' ? c.ok : tone === 'bad' ? c.danger : tone === 'wait' ? c.attn : null;
  return (
    <Row variant="setting" testID={testID} first={first} {...(icon ? { icon } : {})}>
      <View style={{ flexDirection: stack ? 'column' : 'row', alignItems: stack ? 'flex-start' : 'center', gap: stack ? SPACE.xs / 2 : SPACE.md }}>
        <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{label}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, flex: stack ? undefined : 1, justifyContent: stack ? 'flex-start' : 'flex-end' }}>
          {dot ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /> : null}
          <T style={[small ? TYPE.meta : TYPE.secondary, { color: tone === 'bad' ? c['danger-text'] : c['ink-2'], flexShrink: 1, textAlign: stack ? 'left' : 'right' }]} selectable
            onTextLayout={oneWord && !stack ? (e) => { if (e.nativeEvent.lines.length > 1) setWraps(true); } : undefined}>{value}</T>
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
    <Row variant="setting" icon="unlink" accessibilityLabel={label} accessibilityHint="Asks you to confirm before this phone forgets the Mac." onPress={onPress} testID="unpair">
      <T style={[TYPE.rowTitle, { color: c['danger-text'] }]}>{label}</T>
    </Row>
  );
}
