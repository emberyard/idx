import { StyleSheet, View } from 'react-native';
import { memo, useContext } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { useAttentionCount } from './attention';
import { Icon, Press, T, type IconName } from './kit';
import type { TabId } from './lastTab';
import { back, go, useApp } from './store';
import { CHROME_SCALE, HAIRLINE, HIT, SPACE, TYPE, useTheme } from './theme';
import { useKeyboardUp } from './ui';

const ICON: Readonly<Record<TabId, IconName>> = { chats: 'chats', inbox: 'inbox', settings: 'gear' };

/** Ticket 1942: Chats, Inbox, Settings at the foot of the three top pages. The Inbox stays at the bottom of the stack; the other two stand on it, one at a time. */
export const TabBar = memo(function TabBar({ on }: { on: TabId }) {
  const { c } = useTheme();
  const bottom = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const count = useAttentionCount();
  const typing = useKeyboardUp();
  if (typing) return null;
  const pick = (id: TabId) => {
    if (id === on) return;
    if (id === 'inbox') { back(); return; }
    if (on === 'inbox') { go({ name: id }); return; }
    // From one of the two to the other: back to the Inbox first, so Back never walks through tabs.
    back();
    go({ name: id });
  };
  return (
    <View style={[st.bar, { paddingBottom: bottom, borderTopColor: c.separator, backgroundColor: c.background }]} accessibilityRole="tablist" testID="tab-bar">
      {PHONE_V2.tabs.map((t) => {
        const picked = t.id === on;
        const ink = picked ? c['foreground-strong'] : c['ink-3'];
        const waiting = t.id === 'inbox' && count > 0 ? count : null;
        return (
          <Press key={t.id} onPress={() => pick(t.id)} testID={`tab-${t.id}`} label={waiting ? `${t.label}, ${waiting}` : t.label} role="tab" state={{ selected: picked }} hitSlop={0} style={st.tab}>
            <Icon name={ICON[t.id]} color={ink} size={SPACE.xl - SPACE.xs / 2} />
            <T style={[TYPE.meta, TYPE.num, { color: ink }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>
              {t.label}{waiting ? <T style={[TYPE.metaStrong, TYPE.num, { color: c['attn-text'] }]}>{` ${waiting}`}</T> : null}
            </T>
          </Press>
        );
      })}
    </View>
  );
});

const st = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: HAIRLINE },
  tab: { flex: 1, minHeight: HIT + SPACE.xs, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs / 2, paddingTop: SPACE.xs },
});
