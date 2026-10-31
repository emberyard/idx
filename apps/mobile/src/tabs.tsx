import { Pressable, StyleSheet, View } from 'react-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { badgeCount } from '@idx/phone-core';
import { goTab, useApp, type Tab } from './store';
import { HAIRLINE, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';
import { T } from './ui';

/**
 * IDX-746: the v2 bottom tab bar (Inbox, Projects, Search, Activity). The Inbox tab carries the one count of what needs you.
 * Each tab is a plain labelled button (`tab-<id>`); the selected one is in the accent and says so for VoiceOver (never colour alone).
 */
export function TabBar() {
  const { c } = useTheme();
  const tab = useApp((x) => x.tab);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const count = badgeCount({ sessions, attention, projects, snoozes });
  return (
    <View style={[st.bar, { borderTopColor: c.separator, backgroundColor: c.background }]} accessibilityRole="tablist" testID="tab-bar">
      {PHONE_V2.tabs.map((t) => {
        const on = tab === t.id;
        const label = t.id === 'inbox' && count > 0 ? `${t.label}, ${count}` : t.label;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => goTab(t.id as Tab)} testID={`tab-${t.id}`}
            style={({ pressed }) => [st.tab, pressed ? { backgroundColor: c.hover } : null]}>
            <T style={[TYPE.footnote, on ? SEMIBOLD : null, { color: on ? c.accent : c['muted-foreground'] }]} numberOfLines={1}>{t.label}</T>
            {t.id === 'inbox' && count > 0 ? <T style={[TYPE.caption, SEMIBOLD, { color: c['attn-needs-foreground'] }]} testID="tab-inbox-count">{count}</T> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: HAIRLINE, paddingBottom: SPACE.xs },
  tab: { flex: 1, minHeight: SPACE.xxl + SPACE.sm, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs / 2, paddingVertical: SPACE.sm },
});
