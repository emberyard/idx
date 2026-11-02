import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { badgeCount } from '@idx/phone-core';
import { goTab, useApp, type Tab } from './store';
import { HAIRLINE, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';
import { T } from './ui';

/**
 * The v2 bottom tab bar. Each tab is an icon over its name, 49 pt tall, then the home-indicator inset.
 * The Inbox icon carries the count of what needs you as a filled badge.
 */
export function TabBar() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const tab = useApp((x) => x.tab);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const count = badgeCount({ sessions, attention, projects, snoozes });
  return (
    <View style={[st.bar, { borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: insets.bottom }]} accessibilityRole="tablist" testID="tab-bar">
      {PHONE_V2.tabs.map((t) => {
        const on = tab === t.id;
        const color = on ? c.accent : c['muted-foreground'];
        const label = t.id === 'inbox' && count > 0 ? `${t.label}, ${count}` : t.label;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => goTab(t.id as Tab)} testID={`tab-${t.id}`}
            style={({ pressed }) => [st.tab, pressed ? { backgroundColor: c.hover } : null]}>
            <View>
              <TabIcon id={t.id} color={color} />
              {t.id === 'inbox' && count > 0 ? (
                <View style={[st.badge, { backgroundColor: c['attn-needs-foreground'] }]} testID="tab-inbox-count">
                  <T style={[TYPE.caption, SEMIBOLD, { color: c.background }]} maxFontSizeMultiplier={1}>{count}</T>
                </View>
              ) : null}
            </View>
            <T style={[TYPE.caption, on ? SEMIBOLD : null, { color }]} numberOfLines={1}>{t.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A small drawn icon (no icon font): tray, folder, ring, pulse. */
function TabIcon({ id, color }: { id: string; color: string }) {
  const box = PHONE_V2.tabIconPt;
  if (id === 'projects') {
    return (
      <View style={{ width: box, height: box, justifyContent: 'flex-end' }} accessibilityElementsHidden>
        <View style={{ height: box * 0.62, borderWidth: HAIRLINE * 2, borderColor: color, borderRadius: SPACE.xs }} />
        <View style={{ position: 'absolute', top: box * 0.12, left: 0, width: box * 0.46, height: box * 0.22, borderWidth: HAIRLINE * 2, borderColor: color, borderBottomWidth: 0, borderTopLeftRadius: SPACE.xs, borderTopRightRadius: SPACE.xs }} />
      </View>
    );
  }
  if (id === 'search') {
    return (
      <View style={{ width: box, height: box }} accessibilityElementsHidden>
        <View style={{ width: box * 0.62, height: box * 0.62, borderRadius: box, borderWidth: HAIRLINE * 2, borderColor: color, marginTop: SPACE.xs / 2 }} />
        <View style={{ position: 'absolute', width: box * 0.34, height: HAIRLINE * 2, backgroundColor: color, bottom: box * 0.12, right: 0, transform: [{ rotate: '45deg' }] }} />
      </View>
    );
  }
  if (id === 'activity') {
    return (
      <View style={{ width: box, height: box, justifyContent: 'center', gap: SPACE.xs }} accessibilityElementsHidden>
        <View style={{ height: HAIRLINE * 2, backgroundColor: color, width: '100%', borderRadius: HAIRLINE }} />
        <View style={{ height: HAIRLINE * 2, backgroundColor: color, width: '70%', borderRadius: HAIRLINE }} />
        <View style={{ height: HAIRLINE * 2, backgroundColor: color, width: '40%', borderRadius: HAIRLINE }} />
      </View>
    );
  }
  return (
    <View style={{ width: box, height: box, justifyContent: 'flex-end' }} accessibilityElementsHidden>
      <View style={{ height: box * 0.46, borderWidth: HAIRLINE * 2, borderColor: color, borderRadius: SPACE.xs }} />
      <View style={{ position: 'absolute', top: box * 0.22, alignSelf: 'center', width: box * 0.7, height: box * 0.28, borderWidth: HAIRLINE * 2, borderColor: color, borderBottomWidth: 0, borderTopLeftRadius: SPACE.sm, borderTopRightRadius: SPACE.sm }} />
    </View>
  );
}

const st = StyleSheet.create({
  bar: { borderTopWidth: HAIRLINE },
  tab: { flex: 1, height: PHONE_V2.tabBarPt, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs / 2 },
  badge: { position: 'absolute', top: -SPACE.xs, right: -SPACE.sm, minWidth: SPACE.lg, height: SPACE.lg, paddingHorizontal: SPACE.xs / 2, borderRadius: SPACE.sm, alignItems: 'center', justifyContent: 'center' },
});
