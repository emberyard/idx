import type { ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { PRODUCT_NAME, WORDS } from '@idx/protocol/config';
import { PHONE_GRID } from '@idx/tokens';
import { Chevron, GlassButton, Icon, Press, T, type IconName } from './kit';
import { HIT, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';

/** A row's age in the one short form (`WORDS.age`: "now", "1 min", "1 hr", "3 days"). */
export function rowAge(at: number, now: number = Date.now()): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  return min < 1 ? WORDS.age.now : min < 60 ? WORDS.age.minutes(min) : min < 24 * 60 ? WORDS.age.hours(Math.floor(min / 60)) : WORDS.age.days(Math.floor(min / (24 * 60)));
}

/** Ticket 2037: the head of a root page and of a project's page: the large title, the app's mark beside it and the round buttons. It scrolls with the list. */
export function RootTitle({ title, mark = true, right }: { title: string; mark?: boolean; right?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={st.title}>
      <T style={[TYPE.title, SEMIBOLD, st.shrink, { color: c['foreground-strong'] }]} numberOfLines={2} accessibilityRole="header" maxFontSizeMultiplier={PHONE_GRID.titleScale}>{title}</T>
      {mark ? <Image source={require('../assets/icon.png')} style={st.mark} accessibilityLabel={PRODUCT_NAME} /> : null}
      <View style={st.grow} />
      {right}
    </View>
  );
}

/** A round button at the right of a title. */
export function HeadButton({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID: string }) {
  const { c } = useTheme();
  return (
    <GlassButton label={label} onPress={onPress} testID={testID}>
      <Icon name={icon} color={c['foreground-strong']} size={PHONE_GRID.icon} />
    </GlassButton>
  );
}

/** A list's heading: 13 semibold on a 28 pt line, standing on the foot of its 36 pt block, with its count where there is one. */
export function ListHead({ title, count, testID }: { title: string; count?: number; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.head} testID={testID}>
      <T style={[TYPE.metaStrong, st.headText, { color: c['ink-3'] }]} accessibilityRole="header">
        {title}{count !== undefined ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{`  ${count}`}</T> : null}
      </T>
    </View>
  );
}

/** The line that opens what a list keeps folded ("Show 4 more", "Later · 2"). */
export function FoldLine({ label, open, onPress, testID }: { label: string; open: boolean; onPress: () => void; testID: string }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID={testID} label={label} state={{ expanded: open }} hitSlop={0} style={st.fold}>
      <T style={[TYPE.secondary, st.shrink, { color: c['ink-2'] }]}>{label}</T>
      <Chevron color={c['ink-2']} dir={open ? 'down' : 'right'} size={SPACE.md + SPACE.xs / 2} />
    </Press>
  );
}

const st = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, minHeight: PHONE_GRID.titleRow, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  mark: { width: PHONE_GRID.mark, height: PHONE_GRID.mark, borderRadius: SPACE.xs + SPACE.xs / 2 },
  head: { justifyContent: 'flex-end', minHeight: HIT - SPACE.sm, paddingTop: SPACE.xs, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  headText: { lineHeight: PHONE_GRID.text },
  fold: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: PHONE_GRID.gap, minHeight: HIT, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
});
