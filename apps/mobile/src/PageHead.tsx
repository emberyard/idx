import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PHONE_GRID } from '@idx/tokens';
import { Chevron, GlassButton, T } from './kit';
import { HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';

/** Ticket 2041: the head of a pushed page that names itself in large letters (New chat, Settings): the round Back button on its own line. */
export function PageBack({ label, onPress, testID = 'bar-back' }: { label: string; onPress: () => void; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.bar}>
      <GlassButton label={label} onPress={onPress} testID={testID}>
        <Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} />
      </GlassButton>
    </View>
  );
}

/** The large title, on the text edge. It scrolls with the page. */
export function PageTitle({ title }: { title: string }) {
  const { c } = useTheme();
  return (
    <View style={st.title}>
      <T style={[TYPE.title, SEMIBOLD, { color: c['foreground-strong'] }]} accessibilityRole="header">{title}</T>
    </View>
  );
}

/** A group's heading on Settings, standing on the foot of its block, with one quiet fact at the right where there is one. */
export function SettingsHead({ title, right, testID }: { title: string; right?: string | undefined; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.head} testID={testID}>
      <T style={[TYPE.metaStrong, st.headText, { color: c['ink-3'] }]} accessibilityRole="header">{title}</T>
      {right ? <T style={[TYPE.meta, st.headText, st.headRight, { color: c['ink-3'] }]}>{right}</T> : null}
    </View>
  );
}

/** One flat group of rows, or of an account's limits (`pad`). `gap` stands a second group under the first. */
export function SettingsGroup({ children, pad, gap, testID }: { children: ReactNode; pad?: boolean; gap?: boolean; testID?: string }) {
  const { c } = useTheme();
  return <View style={[st.group, pad ? st.pad : null, gap ? st.gap : null, { backgroundColor: c.fill }]} testID={testID}>{children}</View>;
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', alignContent: 'flex-end', justifyContent: 'space-between', columnGap: SPACE.sm, minHeight: HIT - SPACE.sm, paddingTop: SPACE.xs, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  headText: { lineHeight: PHONE_GRID.text },
  headRight: { flexShrink: 1, textAlign: 'right' },
  group: { marginHorizontal: PHONE_GRID.edge, borderRadius: RADIUS.control, overflow: 'hidden' },
  pad: { padding: SPACE.md, marginBottom: PHONE_GRID.gap },
  gap: { marginTop: PHONE_GRID.gap },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: HIT + SPACE.sm, paddingTop: SPACE.xs, paddingHorizontal: PHONE_GRID.edge },
  title: { justifyContent: 'center', minHeight: HIT + SPACE.sm, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
});
