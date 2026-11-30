import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { APP_VERSION } from '../appInfo';
import { HAIRLINE, MAX_SCALE, SPACE, TYPE, useTheme } from '../theme';
import { updateKind } from '../links';
import { Screen } from '../ui';
import { Button, Grouped, Row, T } from '../kit';
import { useProbe } from '../probe';

export type UpdateKind = 'macPairing' | 'macOld' | 'appOld';

/** IDX-746: the Mac and this app cannot work together. Words are `PHONE_COMPAT.copy` (plan §4). Your chats are untouched. */
export function updateCopy(kind: UpdateKind, hostVersion: string | null, minVersion: string): { title: string; body: string } {
  const C = PHONE_COMPAT.copy;
  if (kind === 'macPairing') return { title: C.macPairing.title, body: C.macPairing.body(minVersion) };
  // IDX-1185 PH-32: the Mac is the side that is old. Name IDX, and say which version this iPhone needs.
  if (kind === 'macOld') return { title: 'Update IDX on your Mac', body: `This iPhone needs IDX ${minVersion} or later on the Mac` };
  return { title: C.appOld.title, body: C.appOld.body(hostVersion).replaceAll('IDX Remote', 'IDX') };
}

/** Opens the Mac's own web phone app in Safari: it is served by the Mac, so it always matches the Mac. */
export const openInSafari = (origin: string): Promise<unknown> => Linking.openURL(`${origin}/`);

export function UpdateNeededScreen({ kind: asked, hostVersion, minVersion, origin, onTryAgain, onReadOnly }: { kind: UpdateKind; hostVersion: string | null; minVersion: string; origin: string; onTryAgain: () => void; onReadOnly?: () => void }) {
  const viewport = useProbe('viewport', 'update-list', 'update');
  const { c } = useTheme();
  const C = PHONE_COMPAT.copy;
  // The older side is named from the two version numbers, so a Mac behind this app is never told to update the app.
  const kind: UpdateKind = asked === 'macPairing' ? asked : updateKind(asked === 'macOld' ? 'mac-too-old' : 'app-too-old', hostVersion);
  const { title, body } = updateCopy(kind, hostVersion, minVersion);
  return (
    <Screen testID="screen-update-needed">
      <ScrollView ref={viewport} contentContainerStyle={st.page}>
        <T style={[TYPE.largeTitle, { color: c['foreground-strong'] }]} accessibilityRole="header" testID="update-title" maxFontSizeMultiplier={MAX_SCALE}>{title}</T>
        <T style={[TYPE.rowTitle, { color: c['ink-2'] }]} testID="update-body">{body}</T>
        {kind === 'appOld' ? null : (
          <Grouped testID="update-facts">
            {hostVersion ? <Row variant="setting" first testID="update-mac"><T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{PHONE_NATIVE.settings.onThisMac(hostVersion)}</T></Row> : null}
            <Row variant="setting" first={!hostVersion} testID="update-needs"><T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{PHONE_NATIVE.settings.needsIdx(minVersion)}</T></Row>
            <Row variant="setting" testID="update-phone"><T style={[TYPE.rowTitle, { color: c['ink-2'] }]}>{PHONE_NATIVE.settings.onThisPhone(APP_VERSION)}</T></Row>
          </Grouped>
        )}
        {kind === 'appOld' ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="update-app-version">{PHONE_NATIVE.settings.thisApp(APP_VERSION)}</T>
          : <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="update-which">{PHONE_NATIVE.settings.macIsOlder}</T>}
      </ScrollView>
      <View style={[st.actions, { borderTopColor: c.hairline, backgroundColor: c.background }]}>
        {kind === 'appOld'
          ? <Button size="big" variant="primary" label={C.openTestFlight} onPress={() => void Linking.openURL(PHONE_COMPAT.testflightUrl)} testID="update-testflight" />
          : <Button size="big" variant="primary" label={C.tryAgain} onPress={onTryAgain} testID="update-retry" />}
        <Button size="big" variant="quiet" label={C.useInSafari} onPress={() => void openInSafari(origin)} testID="update-safari" />
        {kind === 'macOld' && onReadOnly ? <Button size="big" variant="quiet" label="Browse read-only" onPress={onReadOnly} testID="update-readonly" /> : null}
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: SPACE.lg, paddingTop: SPACE.xxl, paddingBottom: SPACE.lg, gap: SPACE.lg },
  /** The one primary action is pinned at the bottom, in thumb reach. */
  actions: { gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.sm, borderTopWidth: HAIRLINE },
});
