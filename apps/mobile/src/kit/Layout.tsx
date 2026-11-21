import { Children, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SHADOW, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, T, type IconName } from './base';
import { Press } from './Press';

/**
 * Phone v2 layout parts (spec MOBILE-V2-SPEC section 5). A screen is a stack of Sections; a Section is a header line and either plain rows on the page
 * (lists of chats) or one grouped surface (settings, details). Nothing nests a box inside a box: a grouped section is the only raised surface in it.
 */
export function Section({ title, count, action, children, grouped, testID, footer, first }: {
  title?: string | undefined; count?: number | undefined; action?: ReactNode; children: ReactNode; grouped?: boolean; testID?: string; footer?: string | undefined;
  /** The first section on a screen sits closer to the title. */ first?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View style={[st.section, first ? st.sectionFirst : null]} testID={testID}>
      {title ? (
        <View style={st.head}>
          <T style={[TYPE.section, st.grow, { color: c['ink-2'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
            {title}{count ? <T style={[TYPE.section, TYPE.num, { color: c['ink-3'] }]}>{`  ${count}`}</T> : null}
          </T>
          {action}
        </View>
      ) : null}
      {grouped ? <Grouped>{children}</Grouped> : children}
      {footer ? <T style={[TYPE.meta, st.footer, { color: c['ink-3'] }]}>{footer}</T> : null}
    </View>
  );
}

/** One raised surface (radius 14, hairline) holding rows; the rows draw their own inset separators. */
export function Grouped({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { c } = useTheme();
  const kids = Children.toArray(children).filter((k) => isValidElement(k));
  return <View testID={testID} style={[st.grouped, { backgroundColor: c.raised, borderColor: c.hairline }, style]}>{kids}</View>;
}

/**
 * The compact bar of a pushed screen: chevron back (44 pt, no word), the title on one line (middle truncation) with a quiet subtitle, and up to
 * two actions at the right. The hairline under it shows only once the content has scrolled (`scrolled`).
 */
export function NavBar({ title, subtitle, onBack, backLabel, right, scrolled, truncate = 'tail', testID = 'nav-bar' }: {
  /** `tail` (default): one line, cut at the end. `middle` keeps both ends of a path-like title. */ truncate?: 'tail' | 'middle'; title: string; subtitle?: string | undefined; onBack?: (() => void) | undefined; backLabel: string; right?: ReactNode; scrolled?: boolean; testID?: string;
}) {
  const { c } = useTheme();
  return (
    <View style={[st.bar, { borderBottomColor: scrolled ? c.hairline : 'transparent' }]} testID={testID}>
      <View style={st.barSide}>
        {onBack ? (
          <Press onPress={onBack} testID="bar-back" label={backLabel} style={st.back} hitSlop={0}>
            <Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} />
          </Press>
        ) : null}
      </View>
      <View style={st.barTitle}>
        <T style={[TYPE.navTitle, { color: c['foreground-strong'] }]} numberOfLines={1} ellipsizeMode={truncate} cutOk accessibilityRole="header" accessibilityLabel={title} maxFontSizeMultiplier={CHROME_SCALE}>{title}</T>
        {subtitle ? <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{subtitle}</T> : null}
      </View>
      <View style={[st.barSide, st.barRight]}>{right}</View>
    </View>
  );
}

/** A 44 pt icon target with a bare SF Symbol (nav bar actions, the composer's small controls use their own). */
export function BarIcon({ name, label, onPress, testID }: { name: IconName; label: string; onPress: () => void; testID: string }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID={testID} label={label} style={st.barIcon} hitSlop={0}>
      <Icon name={name} color={c['foreground-strong']} size={SPACE.lg + SPACE.xs + SPACE.xs / 2} />
    </Press>
  );
}

/** The one floating action (New chat): an accent capsule in the thumb zone, bottom right, over the list. */
export function FloatingAction({ label, icon, onPress, testID, bottom }: { label: string; icon: IconName; onPress: () => void; testID: string; bottom: number }) {
  const { c } = useTheme();
  return (
    <View pointerEvents="box-none" style={[st.fabWrap, { bottom }]}>
      <Press onPress={onPress} testID={testID} label={label} hitSlop={0} style={[st.fab, SHADOW.float, { backgroundColor: c.accent }]}>
        <Icon name={icon} color={c['on-accent']} size={SPACE.lg + SPACE.xs} />
        <T style={[TYPE.button, { color: c['on-accent'] }]} maxFontSizeMultiplier={CHROME_SCALE}>{label}</T>
      </Press>
    </View>
  );
}

/** Space a floating action needs under a list so the last row can scroll clear of it. */
export const FLOATING_CLEARANCE = HIT + SPACE.xl + SPACE.sm;

const st = StyleSheet.create({
  grow: { flex: 1 },
  section: { marginTop: SPACE.xl + SPACE.xs },
  sectionFirst: { marginTop: SPACE.sm },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.lg, gap: SPACE.sm },
  footer: { marginTop: SPACE.sm, marginHorizontal: SPACE.lg + SPACE.lg },
  grouped: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: HIT + SPACE.xs, paddingHorizontal: SPACE.xs, borderBottomWidth: HAIRLINE },
  barSide: { minWidth: HIT * 2, flexDirection: 'row', alignItems: 'center' },
  barRight: { justifyContent: 'flex-end' },
  back: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  barIcon: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  barTitle: { flex: 1, alignItems: 'center', justifyContent: 'center', minWidth: 0 },
  fabWrap: { position: 'absolute', right: SPACE.lg, left: SPACE.lg, alignItems: 'flex-end' },
  fab: { minHeight: HIT + SPACE.xs + SPACE.xs / 2, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg + SPACE.xs, borderRadius: RADIUS.pill },
});
