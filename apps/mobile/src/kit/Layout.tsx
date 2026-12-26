import { Children, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { CHROME_SCALE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, T, type IconName } from './base';
import { Press } from './Press';
import { Inset, Lift } from './Surfaces';
import { PHONE_GRID } from '@idx/tokens';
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
          <T style={[TYPE.metaStrong, st.grow, { color: c['ink-3'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
            {title}{count ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{`  ${count}`}</T> : null}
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
  return <Lift testID={testID} radius={RADIUS.groupCard} style={[st.grouped, style]}><Inset.Provider value={PHONE_GRID.edge}>{kids}</Inset.Provider></Lift>;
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
  // Ticket 2028: round 44 pt buttons at the corners, the title beside Back on the left, no divider line.
  const probe = useProbe('chrome', testID, title, { strict: true });
  const layer = useOwnLayer(testID);
  return (
    <View ref={probe} style={st.bar} testID={testID}><ProbeLayer.Provider value={layer}>
      {left ?? (onBack ? (
        <Press onPress={onBack} testID="bar-back" label={backLabel} style={[st.glass, { backgroundColor: c.fill }]} hitSlop={0}>
          <Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} />
        </Press>
      ) : null)}
      <View style={st.barTitle}>
        <T style={[TYPE.navTitle, { color: c['foreground-strong'] }]} numberOfLines={titleLines} ellipsizeMode={truncate} cutOk accessibilityRole="header" accessibilityLabel={title} maxFontSizeMultiplier={CHROME_SCALE}>{title}</T>
        {subtitle ? (
          <View style={st.subRow}>
            {subtitleMark && isBrandIcon(subtitleMark) ? <BrandMark id={subtitleMark} size={14} mono={c['ink-3']} /> : null}
            <T style={[TYPE.caption, st.subText, { color: c['ink-3'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{subtitle}</T>
          </View>
        ) : null}
      </View>
      {right ? <View style={st.barSide}>{right}</View> : null}
    </ProbeLayer.Provider></View>
  );
}

/**
 * Ticket 2028: the line under a chat's header, on the text edge: the agent's mark and words on the left, one thing (the limit chip) on the right.
 * At large text the two take a line each.
 */
export function SubLine({ mark, text, right, testID = 'sub-line' }: { mark?: string | undefined; text: string; right?: ReactNode; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.sub} testID={testID}>
      <View style={st.subRow}>
        {mark && isBrandIcon(mark) ? <BrandMark id={mark} size={14} mono={c['ink-2']} /> : null}
        <T style={[TYPE.meta, st.subText, { color: c['ink-2'] }]} numberOfLines={2}>{text}</T>
      </View>
      {right}
    </View>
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

const st = StyleSheet.create({
  grow: { flex: 1 },
  section: { marginTop: SPACE.xl + SPACE.xs },
  sectionFirst: { marginTop: SPACE.sm },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: HIT - SPACE.sm, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge, gap: SPACE.sm },
  footer: { marginTop: SPACE.sm, marginLeft: PHONE_GRID.text, marginRight: PHONE_GRID.edge },
  grouped: { marginHorizontal: PHONE_GRID.edge },
  bar: { flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, minHeight: HIT + SPACE.md, paddingHorizontal: PHONE_GRID.edge },
  barSide: { minWidth: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  sub: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: SPACE.md, minHeight: PHONE_GRID.text, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  glass: { width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
  barTitle: { flex: 1, minWidth: 0, minHeight: HIT, justifyContent: 'center' },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2, maxWidth: '100%', flexShrink: 1 },
  subText: { flexShrink: 1 },
});
