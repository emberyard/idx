import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { APP_VERSION } from '../appInfo';
import { RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Btn, Screen, T, s } from '../ui';

export type UpdateKind = 'macPairing' | 'macOld' | 'appOld';

/** IDX-746: the Mac and this app cannot work together. Words are `PHONE_COMPAT.copy` (plan §4). Your chats are untouched. */
export function updateCopy(kind: UpdateKind, hostVersion: string | null, minVersion: string): { title: string; body: string } {
  const C = PHONE_COMPAT.copy;
  if (kind === 'macPairing') return { title: C.macPairing.title, body: C.macPairing.body(minVersion) };
  if (kind === 'macOld') return { title: C.macOld.title, body: C.macOld.body(hostVersion) };
  return { title: C.appOld.title, body: C.appOld.body(hostVersion) };
}

/** Opens the Mac's own web phone app in Safari: it is served by the Mac, so it always matches the Mac. */
export const openInSafari = (origin: string): Promise<unknown> => Linking.openURL(`${origin}/`);

export function UpdateNeededScreen({ kind, hostVersion, minVersion, origin, onTryAgain }: { kind: UpdateKind; hostVersion: string | null; minVersion: string; origin: string; onTryAgain: () => void }) {
  const { c } = useTheme();
  const C = PHONE_COMPAT.copy;
  const { title, body } = updateCopy(kind, hostVersion, minVersion);
  return (
    <Screen testID="screen-update-needed">
      <ScrollView contentContainerStyle={st.page}>
        <View style={[st.card, { backgroundColor: c.card, borderColor: c.separator }]}>
          <T style={[TYPE.title2, { color: c['foreground-strong'] }]} accessibilityRole="header" testID="update-title">{title}</T>
          <T style={[TYPE.body, { color: c['muted-foreground'] }]} testID="update-body">{body}</T>
          {hostVersion || kind !== 'appOld' ? (
            <View style={[st.facts, { borderTopColor: c.separator }]} testID="update-facts">
              {hostVersion ? <T style={[TYPE.subhead, { color: c['foreground-strong'] }]} testID="update-mac">{PHONE_NATIVE.settings.onThisMac(hostVersion)}</T> : null}
              {kind === 'appOld' ? null : <T style={[TYPE.subhead, { color: c['foreground-strong'] }]} testID="update-needs">{PHONE_NATIVE.settings.needsIdx(minVersion)}</T>}
            </View>
          ) : null}
          {kind === 'appOld' ? <T style={[TYPE.footnote, { color: c['subtle-foreground'] }]} testID="update-app-version">{PHONE_NATIVE.settings.thisApp(APP_VERSION)}</T> : null}
        </View>
        <View style={s.grow} />
        <View style={st.actions}>
          {kind === 'appOld'
            ? <Btn big kind="primary" label={C.openTestFlight} onPress={() => void Linking.openURL(PHONE_COMPAT.testflightUrl)} testID="update-testflight" />
            : <Btn big kind="primary" label={C.tryAgain} onPress={onTryAgain} testID="update-retry" />}
          <Btn kind="plain" label={C.useInSafari} onPress={() => void openInSafari(origin)} testID="update-safari" />
        </View>
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { flexGrow: 1, padding: SPACE.lg, gap: SPACE.lg },
  card: { gap: SPACE.sm, marginTop: SPACE.xl, padding: SPACE.lg, borderRadius: RADIUS.card, borderWidth: StyleSheet.hairlineWidth },
  facts: { gap: SPACE.xs, marginTop: SPACE.xs, paddingTop: SPACE.sm, borderTopWidth: StyleSheet.hairlineWidth },
  actions: { gap: SPACE.xs, paddingBottom: SPACE.sm },
});
