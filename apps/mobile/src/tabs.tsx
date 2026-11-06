import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { badgeCount } from '@idx/phone-core';
import { goTab, useApp, type Tab } from './store';
import { CHROME_SCALE, HAIRLINE, MEDIUM, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';
import { Icon, T, type IconName } from './ui';

const ICON: Readonly<Record<Tab, IconName>> = { inbox: 'inbox', projects: 'folder', search: 'search', activity: 'pulse' };

/** DECISION-one-triage: the phone shows Inbox and Projects, same as the phone web. Search and Activity stay in the app, not in the bar. */
const BAR: ReadonlyArray<(typeof PHONE_V2.tabs)[number]> = PHONE_V2.tabs.filter((t) => t.id === 'inbox' || t.id === 'projects');

/**
 * Bottom tabs: Inbox and Projects, side by side. The count on Inbox uses the same accent as the primary button.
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
      {BAR.map((t) => {
        const on = tab === t.id;
        const color = on ? c['foreground-strong'] : c['subtle-foreground'];
        const label = t.id === 'inbox' && count > 0 ? `${t.label}, ${count}` : t.label;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => goTab(t.id as Tab)} testID={`tab-${t.id}`}
            style={({ pressed }) => [st.tab, pressed ? { opacity: 0.6 } : null]}>
            <View>
              <Icon name={ICON[t.id as Tab]} color={color} size={PHONE_V2.tabIconPt} />
              {t.id === 'inbox' && count > 0 ? (
                <View style={[st.badge, { backgroundColor: c.accent, borderColor: c.background }]} testID="tab-inbox-count">
                  <T style={[TYPE.caption, SEMIBOLD, st.badgeText, { color: c['on-accent'] }]} maxFontSizeMultiplier={1}>{count > 99 ? '99+' : count}</T>
                </View>
              ) : null}
            </View>
            <T style={[TYPE.caption, on ? SEMIBOLD : MEDIUM, { color }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{t.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: HAIRLINE },
  tab: { flex: 1, minHeight: PHONE_V2.tabBarPt, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs / 2, paddingTop: SPACE.xs },
  badge: { position: 'absolute', top: -SPACE.xs, right: -SPACE.md, minWidth: SPACE.lg + SPACE.xs, height: SPACE.lg + SPACE.xs, paddingHorizontal: SPACE.xs, borderRadius: SPACE.md, borderWidth: HAIRLINE * 2, alignItems: 'center', justifyContent: 'center' },
  badgeText: { lineHeight: SPACE.lg },
});
