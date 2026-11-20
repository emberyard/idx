import { Pressable, StyleSheet, View } from 'react-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { CHROME_SCALE, HAIRLINE, MEDIUM, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Icon, T, type IconName } from './base';

/**
 * IDX-1164 (wave 3, lane K5): the native Tabs on the shared contract. `underline` is the bottom tab bar (an icon over a word, `PHONE_V2.tabBarPt` tall,
 * the home-indicator padding added by the caller); `segmented` is the same set as a row of words. Tabs may carry a count (the Inbox's waiting number).
 */
export const TABS_VARIANTS = ['segmented', 'underline'] as const;
export const TABS_SIZES = { regular: PHONE_V2.tabBarPt } as const;
export interface TabItem { id: string; label: string; icon?: IconName; count?: number | undefined }

export function Tabs({ items, value, onChange, variant = 'underline', bottomInset = 0, testID, trailing }: { items: ReadonlyArray<TabItem>; value: string; onChange: (id: string) => void; variant?: (typeof TABS_VARIANTS)[number]; bottomInset?: number; testID: string; /** An action at the bar's right end (New chat), in the thumb zone. */ trailing?: React.ReactNode }) {
  const { c } = useTheme();
  const bar = variant === 'underline';
  return (
    <View style={[st.bar, bar ? { height: TABS_SIZES.regular + bottomInset, borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: bottomInset } : st.seg]} accessibilityRole="tablist" testID={testID}>
      {items.map((t) => {
        const on = value === t.id;
        const color = on ? c['foreground-strong'] : c['subtle-foreground'];
        const count = t.count ?? 0;
        const label = count > 0 ? `${t.label}, ${count}` : t.label;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => onChange(t.id)} testID={`tab-${t.id}`}
            style={({ pressed }) => [bar ? st.tab : st.segTab, pressed ? { opacity: 0.6 } : null]}>
            <View>
              {bar && t.icon ? <Icon name={t.icon} color={color} size={PHONE_V2.tabIconPt} /> : null}
              {bar && count > 0 ? (
                <View style={[st.badge, { backgroundColor: c['attn-fill'], borderColor: c.background }]} testID={`tab-${t.id}-count`}>
                  <T style={[TYPE.caption, SEMIBOLD, st.badgeText, { color: c['on-attn'] }]} maxFontSizeMultiplier={1}>{count > 99 ? '99+' : count}</T>
                </View>
              ) : null}
            </View>
            <T style={[TYPE.caption, on ? SEMIBOLD : MEDIUM, { color }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{t.label}</T>
          </Pressable>
        );
      })}
      {trailing ? <View style={st.trailing}>{trailing}</View> : null}
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: HAIRLINE },
  seg: { borderTopWidth: 0, minHeight: TABS_SIZES.regular },
  tab: { flex: 1, minHeight: TABS_SIZES.regular, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs / 2, paddingTop: SPACE.xs },
  segTab: { flex: 1, minHeight: TABS_SIZES.regular, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -SPACE.xs, right: -SPACE.md, minWidth: SPACE.lg + SPACE.xs, height: SPACE.lg + SPACE.xs, paddingHorizontal: SPACE.xs, borderRadius: SPACE.md, borderWidth: HAIRLINE * 2, alignItems: 'center', justifyContent: 'center' },
  badgeText: { lineHeight: SPACE.lg },
  trailing: { justifyContent: 'center', paddingHorizontal: SPACE.lg, paddingTop: SPACE.xs },
});
