import { StyleSheet, View } from 'react-native';
import { MenuView, type MenuAction } from '@react-native-menu/menu';
import { HAIRLINE, HIT, SPACE, useTheme } from '../theme';
import { Icon, type IconName } from './base';

/** One entry of a native menu. `on` draws the system check mark (the current choice). */
export interface MenuChoice { id: string; title: string; on?: boolean; onPress: () => void }
/**
 * A group of choices. Without a `title` its entries sit at the top level of the menu; with one, they open as a submenu of that name
 * (a long list, such as every project, stays one tap deeper instead of pushing the other choices off the screen).
 */
export interface MenuGroup { id: string; title?: string | undefined; items: readonly MenuChoice[] }

const action = (item: MenuChoice): MenuAction => ({ id: item.id, title: item.title, ...(item.on ? { state: 'on' as const } : {}) });

/** The menu the system draws for these groups. Pure, so a test can read it without a native view. */
export function menuActions(groups: readonly MenuGroup[]): MenuAction[] {
  return groups.flatMap((g): MenuAction[] => {
    if (g.items.length === 0) return [];
    return g.title ? [{ id: g.id, title: g.title, subactions: g.items.map(action) }] : g.items.map(action);
  });
}

/** Runs the entry with this id, wherever it sits. Returns whether one was found. */
export function runChoice(groups: readonly MenuGroup[], id: string): boolean {
  const hit = groups.flatMap((g) => g.items).find((i) => i.id === id);
  hit?.onPress();
  return !!hit;
}

/**
 * IDX-1247: a bare 44 pt icon in a navigation bar that opens a native menu on tap (Filter, More). `marked` puts a small accent dot on the icon
 * (a filter is on). The label is for VoiceOver.
 */
export function MenuButton({ icon, label, groups, testID, marked, glass }: { icon: IconName; label: string; groups: readonly MenuGroup[]; testID: string; marked?: boolean; /** A round glass disc (white at 8%): the bar's corner button. */ glass?: boolean }) {
  const { c } = useTheme();
  return (
    <MenuView actions={menuActions(groups)} onPressAction={({ nativeEvent }) => { runChoice(groups, nativeEvent.event); }}>
      <View style={[st.box, glass ? { backgroundColor: c.fill, borderRadius: HIT / 2 } : null]} testID={testID} accessible accessibilityRole="button" accessibilityLabel={label} accessibilityState={marked ? { selected: true } : {}}>
        <Icon name={icon} color={c.foreground} size={SPACE.lg + SPACE.xs + SPACE.xs / 2} />
        {marked ? <View style={[st.dot, { backgroundColor: c.accent, borderColor: c.background }]} testID={`${testID}-marked`} /> : null}
      </View>
    </MenuView>
  );
}

const st = StyleSheet.create({
  box: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: SPACE.sm, right: SPACE.sm, width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: SPACE.sm, borderWidth: HAIRLINE * 2 },
});
