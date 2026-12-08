import { Children, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SPACE, TYPE, shadowFor, useTheme } from '../theme';
import { Chevron, Icon, T, type IconName } from './base';
import { Press } from './Press';
import { Lift, TopLight } from './Surfaces';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { ProbeLayer, useOwnLayer, useProbe } from '../probe';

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

/** One lifted sheet (radius 14, one rim, top light, soft drop) holding rows; the rows draw their own inset separators. */
export function Grouped({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const kids = Children.toArray(children).filter((k) => isValidElement(k));
  return <Lift testID={testID} radius={RADIUS.groupCard} style={[st.grouped, style]}>{kids}</Lift>;
}

/**
 * The compact bar of a pushed screen: chevron back (44 pt, no word), the title on one line (middle truncation) with a quiet subtitle, and up to
 * two actions at the right. The hairline under it shows only once the content has scrolled (`scrolled`).
 */
export function NavBar({ title, subtitle, subtitleMark, onBack, backLabel, left, right, scrolled: _scrolled, truncate = 'tail', titleLines = 1, testID = 'nav-bar' }: {
  /** IDX-1592: how many lines a long title may take before it is cut (the chat uses 2). */ titleLines?: number;
  /** `tail` (default): one line, cut at the end. `middle` keeps both ends of a path-like title. */ truncate?: 'tail' | 'middle'; title: string; subtitle?: string | undefined; /** The agent's own mark, drawn before the subtitle. */ subtitleMark?: string | undefined; onBack?: (() => void) | undefined; backLabel: string;
  /** Replaces the back button (the list's menu button). */ left?: ReactNode; right?: ReactNode; scrolled?: boolean; testID?: string;
}) {
  const { c } = useTheme();
  // IDX-1113 look pass (phone drawing): round 44 pt glass buttons at the corners, the title centred between them, no divider line.
  const probe = useProbe('chrome', testID, title, { strict: true });
  const layer = useOwnLayer(testID);
  return (
    <View ref={probe} style={st.bar} testID={testID}><ProbeLayer.Provider value={layer}>
      <View style={st.barTitle} pointerEvents="none">
        <T style={[TYPE.navTitle, { color: c['foreground-strong'] }]} numberOfLines={titleLines} ellipsizeMode={truncate} cutOk accessibilityRole="header" accessibilityLabel={title} maxFontSizeMultiplier={CHROME_SCALE}>{title}</T>
        {subtitle ? (
          <View style={st.subRow}>
            {subtitleMark && isBrandIcon(subtitleMark) ? <BrandMark id={subtitleMark} size={14} mono={c['ink-3']} /> : null}
            <T style={[TYPE.caption, st.subText, { color: c['ink-3'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{subtitle}</T>
          </View>
        ) : null}
      </View>
      <View style={st.barSide}>
        {left ?? (onBack ? (
          <Press onPress={onBack} testID="bar-back" label={backLabel} style={[st.glass, { backgroundColor: c.fill }]} hitSlop={0}>
            <Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} />
          </Press>
        ) : null)}
      </View>
      <View style={[st.barSide, st.barRight]}>{right}</View>
    </ProbeLayer.Provider></View>
  );
}

/** A round 44 pt glass button (white at 8%): the bar's corner buttons and the list's search. */
export function GlassButton({ name, label, onPress, testID, children }: { name?: IconName; label: string; onPress: () => void; testID: string; children?: ReactNode }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID={testID} label={label} style={[st.glass, { backgroundColor: c.fill }]} hitSlop={0}>
      {name ? <Icon name={name} color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} /> : null}
      {children}
    </Press>
  );
}

/** A bar action: a round glass button with its symbol. */
export function BarIcon({ name, label, onPress, testID }: { name: IconName; label: string; onPress: () => void; testID: string }) {
  return <GlassButton name={name} label={label} onPress={onPress} testID={testID} />;
}

/** The one floating action (New chat): an accent capsule in the thumb zone, bottom right, over the list. */
export function FloatingAction({ label, icon, onPress, testID, bottom }: { label: string; icon: IconName; onPress: () => void; testID: string; bottom: number }) {
  const { c, name } = useTheme();
  const probe = useProbe('chrome', `${testID}-float`, label, { strict: true });
  const layer = useOwnLayer(`${testID}-float`);
  return (
    <View pointerEvents="box-none" style={[st.fabWrap, { bottom }]}>
      <View ref={probe} pointerEvents="box-none"><ProbeLayer.Provider value={layer}>
      <Press onPress={onPress} testID={testID} label={label} hitSlop={0} style={[st.fab, shadowFor(name, 'lift'), { backgroundColor: c.accent, borderColor: c.rim, borderWidth: HAIRLINE }]}>
        <TopLight radius={HIT} />
        <Icon name={icon} color={c['on-accent']} size={SPACE.lg + SPACE.xs} />
        <T style={[TYPE.button, { color: c['on-accent'] }]} maxFontSizeMultiplier={CHROME_SCALE}>{label}</T>
      </Press>
      </ProbeLayer.Provider></View>
    </View>
  );
}

/** Space a floating action needs under a list so the last row can scroll clear of it. */
export const FLOATING_CLEARANCE = HIT + SPACE.xl + SPACE.sm;

/** The New chat pill is 50 pt high (the phone drawing). */
const FAB_H = HIT + SPACE.xs + SPACE.xs / 2;
const st = StyleSheet.create({
  grow: { flex: 1 },
  section: { marginTop: SPACE.xl + SPACE.xs },
  sectionFirst: { marginTop: SPACE.sm },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.lg, gap: SPACE.sm },
  footer: { marginTop: SPACE.sm, marginHorizontal: SPACE.lg + SPACE.lg },
  grouped: { marginHorizontal: SPACE.lg },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: HIT + SPACE.md, paddingHorizontal: SPACE.lg },
  barSide: { minWidth: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  glass: { width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
  barRight: { justifyContent: 'flex-end' },
  back: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  barIcon: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  barTitle: { position: 'absolute', left: SPACE.lg + HIT * 2 - SPACE.xs * 2, right: SPACE.lg + HIT * 2 - SPACE.xs * 2, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, maxWidth: '100%' },
  subText: { flexShrink: 1 },
  fabWrap: { position: 'absolute', right: SPACE.lg, left: SPACE.lg, alignItems: 'flex-end' },
  fab: { minHeight: FAB_H, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingLeft: SPACE.lg, paddingRight: SPACE.lg + SPACE.xs, borderRadius: RADIUS.pill },
});
