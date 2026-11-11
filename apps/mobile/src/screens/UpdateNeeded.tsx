import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { APP_VERSION } from '../appInfo';
import { SPACE, TYPE, useTheme } from '../theme';
import { Screen } from '../ui';
import { Button, T } from '../kit';

export type UpdateKind = 'macPairing' | 'macOld' | 'appOld';

/** IDX-746: the Mac and this app cannot work together. Words are `PHONE_COMPAT.copy` (plan §4). Your chats are untouched. */
export function updateCopy(kind: UpdateKind, hostVersion: string | null, minVersion: string): { title: string; body: string } {
  // IDX-1185 PH-32: name the side that is old. The app is called IDX. An older Mac is never "update IDX Remote".
  if (kind === 'macOld' || kind === 'macPairing') return { title: 'Update IDX on your Mac', body: `This iPhone needs IDX ${minVersion} or later on the Mac.` };
  return { title: 'Update IDX on this iPhone', body: `This iPhone's IDX is older than ${hostVersion ? `IDX ${hostVersion} on the Mac` : 'the Mac'}. Update IDX in TestFlight. You can still read chats.` };
}

/** Opens the Mac's own web phone app in Safari: it is served by the Mac, so it always matches the Mac. */
export const openInSafari = (origin: string): Promise<unknown> => Linking.openURL(`${origin}/`);

export function UpdateNeededScreen({ kind, hostVersion, minVersion, origin, onTryAgain, onRead }: { kind: UpdateKind; hostVersion: string | null; minVersion: string; origin: string; onTryAgain: () => void; /** Opens the lists and chats without sending. */ onRead?: () => void }) {
  const { c } = useTheme();
  const C = PHONE_COMPAT.copy;
  const { title, body } = updateCopy(kind, hostVersion, minVersion);
  return (
    <Screen testID="screen-update-needed">
      <ScrollView contentContainerStyle={st.page}>
        <View style={st.cluster}>
          <T style={[TYPE.title, st.center, { color: c['foreground-strong'] }]} accessibilityRole="header" testID="update-title">{title}</T>
          <T style={[TYPE.body, st.center, { color: c['muted-foreground'] }]} testID="update-body">{body}</T>
          {kind === 'appOld' ? null : (
            <View style={st.facts} testID="update-facts">
              {hostVersion ? <T style={[TYPE.subhead, st.center, { color: c['foreground-strong'] }]} testID="update-mac">{PHONE_NATIVE.settings.onThisMac(hostVersion)}</T> : null}
              <T style={[TYPE.subhead, st.center, { color: c['foreground-strong'] }]} testID="update-needs">{PHONE_NATIVE.settings.needsIdx(minVersion)}</T>
            </View>
          )}
          {kind === 'appOld' ? <T style={[TYPE.footnote, st.center, { color: c['muted-foreground'] }]} testID="update-app-version">{PHONE_NATIVE.settings.thisApp(APP_VERSION)}</T> : null}
          <View style={st.actions}>
            {kind === 'appOld'
              ? <Button size="big" variant="primary" label={C.openTestFlight} onPress={() => void Linking.openURL(PHONE_COMPAT.testflightUrl)} testID="update-testflight" />
              : <Button size="big" variant="primary" label={C.tryAgain} onPress={onTryAgain} testID="update-retry" />}
            <Button variant="ghost" label={C.useInSafari} onPress={() => void openInSafari(origin)} testID="update-safari" />
            {onRead ? <Button variant="ghost" label="Read chats" onPress={onRead} testID="update-read" /> : null}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'center', padding: SPACE.lg, paddingVertical: SPACE.xxl },
  cluster: { gap: SPACE.md },
  center: { textAlign: 'center' },
  facts: { gap: SPACE.xs },
  actions: { gap: SPACE.xs, marginTop: SPACE.sm },
});
